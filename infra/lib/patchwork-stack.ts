import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecrAssets from 'aws-cdk-lib/aws-ecr-assets';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';

export interface PatchworkStackProps extends cdk.StackProps {
  /** Number of Fargate tasks. More than one gives rolling deploys without downtime. */
  desiredCount?: number;
  /**
   * true (default): the database has deletion protection and survives `cdk destroy`.
   * false: it is deleted with the stack, for throwaway environments.
   */
  retainData?: boolean;
  /** Days of automated database backups to keep (0 to 35). Free-plan projects allow only 1. */
  backupRetentionDays?: number;
  /** Let database storage grow automatically up to this many GiB. 0 turns auto-growth off. */
  maxStorageGiB?: number;
  /**
   * A custom hostname that reaches the app through something else in front of CloudFront (here a Cloudflare
   * tunnel). It is added to the app's allowed origins, and the proxy count goes up by one. CloudFront itself
   * does not know this name: the tunnel must rewrite the Host header to the *.cloudfront.net domain.
   */
  customDomain?: string;
  /**
   * Turns on Amazon Cognito sign-in (email codes, password, and Google when configured). This is the
   * first part of the hosted login address: `<prefix>.auth.<region>.amazoncognito.com`. It must be
   * unique within the Region. Leave unset to build the stack without Cognito.
   */
  authDomainPrefix?: string;
  /**
   * Google OAuth client ID (not secret) from Google Cloud Console. Needs the client secret stored in
   * Secrets Manager under `googleSecretName` *before* deploying: the secret is never in code or context.
   */
  googleClientId?: string;
  /** Name of the Secrets Manager secret holding the Google client secret. */
  googleSecretName?: string;
  /** Container image. Defaults to building ../Dockerfile; tests pass a placeholder. */
  image?: ecs.ContainerImage;
}

const APP_PORT = 8080;
const ORIGIN_HEADER = 'X-Origin-Verify';

/**
 *   viewer ──HTTPS──▶ CloudFront ──HTTP + secret header──▶ ALB ──▶ Fargate task ──TLS──▶ RDS Postgres
 *
 * One container serves both the API and the built client, so the whole app lives on a
 * single origin: no CORS, and the session cookie never crosses sites. CloudFront gives
 * HTTPS on its own *.cloudfront.net domain, so no custom domain is needed to start.
 *
 * Network layout is cost-conscious: no NAT gateway. The task sits in a public subnet with a
 * public IP (needed to pull its image) but its security group only admits the load balancer.
 * The database sits in an isolated subnet with no route to the internet at all.
 */
export class PatchworkStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: PatchworkStackProps = {}) {
    super(scope, id, props);
    const retainData = props.retainData ?? true;
    const backupRetentionDays = props.backupRetentionDays ?? 7;
    const maxStorageGiB = props.maxStorageGiB ?? 100;

    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'data', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    // --- Security groups: each tier only talks to its neighbour -------------------------
    const albSg = new ec2.SecurityGroup(this, 'AlbSg', { vpc, description: 'Load balancer: HTTP from CloudFront' });
    // The header check below is what actually restricts this to CloudFront.
    albSg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'HTTP (requests without the origin secret get 403)');

    const appSg = new ec2.SecurityGroup(this, 'AppSg', { vpc, description: 'Patchwork tasks' });
    const dbSg = new ec2.SecurityGroup(this, 'DbSg', { vpc, description: 'Postgres', allowAllOutbound: false });
    dbSg.addIngressRule(appSg, ec2.Port.tcp(5432), 'Postgres from the app only');

    // --- Database -----------------------------------------------------------------------
    const db = new rds.DatabaseInstance(this, 'Database', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_17 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [dbSg],
      databaseName: 'synth',
      credentials: rds.Credentials.fromGeneratedSecret('synth'),
      allocatedStorage: 20,
      maxAllocatedStorage: maxStorageGiB > 20 ? maxStorageGiB : undefined,
      storageEncrypted: true,
      publiclyAccessible: false,
      multiAz: false, // flip on for production-grade availability (roughly doubles the DB cost)
      backupRetention: cdk.Duration.days(backupRetentionDays),
      deletionProtection: retainData,
      removalPolicy: retainData ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      deleteAutomatedBackups: !retainData,
      cloudwatchLogsExports: ['postgresql'],
      autoMinorVersionUpgrade: true,
    });
    const dbSecret = db.secret!;

    // --- App container ------------------------------------------------------------------
    const cluster = new ecs.Cluster(this, 'Cluster', { vpc });

    const taskDefinition = new ecs.FargateTaskDefinition(this, 'Task', {
      cpu: 256,
      memoryLimitMiB: 512,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.X86_64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });

    const image =
      props.image ??
      ecs.ContainerImage.fromAsset(path.resolve(import.meta.dirname, '../..'), {
        platform: ecrAssets.Platform.LINUX_AMD64,
      });

    // Created below, but the container needs its public URL for the CSRF origin check.
    // CloudFront only depends on the load balancer, not on the service, so there is no cycle.
    const originSecret = new secretsmanager.Secret(this, 'OriginVerify', {
      description: 'Shared secret CloudFront sends so the load balancer only serves CloudFront traffic',
      generateSecretString: { excludePunctuation: true, passwordLength: 40 },
    });

    const alb = new elbv2.ApplicationLoadBalancer(this, 'Alb', {
      vpc,
      internetFacing: true,
      securityGroup: albSg,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      dropInvalidHeaderFields: true,
    });

    const albOrigin = new origins.LoadBalancerV2Origin(alb, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
      customHeaders: { [ORIGIN_HEADER]: originSecret.secretValue.unsafeUnwrap() },
      readTimeout: cdk.Duration.seconds(30),
    });

    const apiBehavior: cloudfront.BehaviorOptions = {
      origin: albOrigin,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      // Forwards cookies, query strings and the Origin header (but not Host) to the app.
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
    };

    const cdn = new cloudfront.Distribution(this, 'Cdn', {
      comment: 'Patchwork',
      defaultBehavior: {
        origin: albOrigin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
        // The app sets Cache-Control itself: hashed assets are immutable, index.html revalidates.
        cachePolicy: cloudfront.CachePolicy.USE_ORIGIN_CACHE_CONTROL_HEADERS,
        compress: true,
      },
      additionalBehaviors: { '/api/*': apiBehavior },
      // minimumProtocolVersion is deliberately not set: CloudFront ignores it on the default
      // *.cloudfront.net certificate. Add a custom domain + ACM cert to enforce TLS 1.2+.
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
    });

    // --- Sign-in: Amazon Cognito ----------------------------------------------------------------
    // Where people reach the app. The OAuth callback must be registered with this exact address.
    const publicUrl = props.customDomain ? `https://${props.customDomain}` : `https://${cdn.distributionDomainName}`;
    // Every address the site can be opened at. Sign-in finishes on the one the person started from, so all must be registered.
    const siteUrls = [`https://${cdn.distributionDomainName}`, ...(props.customDomain ? [`https://${props.customDomain}`] : [])];
    const auth = props.authDomainPrefix ? this.addSignIn(props, siteUrls, retainData) : undefined;

    const logGroup = new logs.LogGroup(this, 'AppLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    taskDefinition.addContainer('app', {
      image,
      portMappings: [{ containerPort: APP_PORT }],
      logging: ecs.LogDrivers.awsLogs({ streamPrefix: 'app', logGroup }),
      readonlyRootFilesystem: true,
      environment: {
        NODE_ENV: 'production',
        PORT: String(APP_PORT),
        // Comma-separated list. The CSRF check accepts a request whose Origin header is any of these.
        APP_ORIGIN: [`https://${cdn.distributionDomainName}`, ...(props.customDomain ? [`https://${props.customDomain}`] : [])].join(','),
        COOKIE_SECURE: 'true',
        // client -> CloudFront -> ALB -> app: two proxies sit in front of us. Through the tunnel there is a third
        // (client -> Cloudflare -> cloudflared -> CloudFront -> ALB), and the address we want is the client's.
        // Trade-off: on the direct *.cloudfront.net path a client could prepend a fake address to
        // X-Forwarded-For and dodge the per-IP rate limit. The limit is a brake, not a security boundary.
        TRUST_PROXY: props.customDomain ? '3' : '2',
        PUBLIC_URL: publicUrl,
        ...(auth && {
          COGNITO_DOMAIN_URL: auth.domainUrl,
          COGNITO_USER_POOL_ID: auth.userPool.userPoolId,
          COGNITO_CLIENT_ID: auth.client.userPoolClientId,
          SIGNIN_GOOGLE: props.googleClientId ? 'true' : 'false',
        }),
      },
      // Credentials are injected by ECS from Secrets Manager at start; they are never in the template.
      secrets: {
        DB_HOST: ecs.Secret.fromSecretsManager(dbSecret, 'host'),
        DB_PORT: ecs.Secret.fromSecretsManager(dbSecret, 'port'),
        DB_NAME: ecs.Secret.fromSecretsManager(dbSecret, 'dbname'),
        DB_USER: ecs.Secret.fromSecretsManager(dbSecret, 'username'),
        DB_PASSWORD: ecs.Secret.fromSecretsManager(dbSecret, 'password'),
        ...(auth && { COGNITO_CLIENT_SECRET: ecs.Secret.fromSecretsManager(auth.clientSecret) }),
      },
    });

    const service = new ecs.FargateService(this, 'Service', {
      cluster,
      taskDefinition,
      desiredCount: props.desiredCount ?? 1,
      assignPublicIp: true, // no NAT gateway; the security group still blocks everything but the ALB
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroups: [appSg],
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
      healthCheckGracePeriod: cdk.Duration.seconds(60),
    });

    const listener = alb.addListener('Http', {
      port: 80,
      open: false,
      defaultAction: elbv2.ListenerAction.fixedResponse(403, {
        contentType: 'text/plain',
        messageBody: 'Forbidden',
      }),
    });
    listener.addTargets('App', {
      priority: 10,
      conditions: [elbv2.ListenerCondition.httpHeader(ORIGIN_HEADER, [originSecret.secretValue.unsafeUnwrap()])],
      port: APP_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [service],
      // Liveness only. The database check lives at /api/health/db so a DB blip cannot
      // make the load balancer pull every healthy task out of rotation.
      healthCheck: { path: '/api/health', healthyHttpCodes: '200', interval: cdk.Duration.seconds(30) },
      deregistrationDelay: cdk.Duration.seconds(30),
    });

    cdk.Tags.of(this).add('app', 'patchwork');

    if (auth) {
      new cdk.CfnOutput(this, 'UserPoolId', { value: auth.userPool.userPoolId });
      new cdk.CfnOutput(this, 'LoginDomain', { value: auth.domainUrl, description: 'Cognito hosted login address' });
      // Paste this into the Google OAuth client's "Authorised redirect URIs".
      new cdk.CfnOutput(this, 'GoogleRedirectUri', { value: `${auth.domainUrl}/oauth2/idpresponse` });
    }
    new cdk.CfnOutput(this, 'SiteUrl', { value: `https://${cdn.distributionDomainName}`, description: 'Open this' });
    new cdk.CfnOutput(this, 'DatabaseSecretArn', { value: dbSecret.secretArn });
    new cdk.CfnOutput(this, 'ClusterName', { value: cluster.clusterName });
    new cdk.CfnOutput(this, 'ServiceName', { value: service.serviceName });
    new cdk.CfnOutput(this, 'LogGroupName', { value: logGroup.logGroupName });
  }

  /**
   * Cognito user pool, its hosted ("managed login") page and the app client our server uses.
   *
   * The browser never holds Cognito tokens. It is sent to the hosted page, Cognito sends it back to our
   * server with a one-time code, our server swaps the code for tokens (proving who it is with the client
   * secret), checks them, and then starts its own session cookie. That is why the client has a secret:
   * it is a server-side ("confidential") client, which is the recommended shape for this flow.
   */
  private addSignIn(props: PatchworkStackProps, siteUrls: string[], retainData: boolean) {
    const userPool = new cognito.UserPool(this, 'Users', {
      userPoolName: 'patchwork',
      featurePlan: cognito.FeaturePlan.ESSENTIALS, // needed for email codes; free for the first 10,000 monthly users
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      // People can choose between an emailed one-time code and a password on the hosted page.
      signInPolicy: { allowedFirstAuthFactors: { password: true, emailOtp: true } },
      standardAttributes: { email: { required: true, mutable: true }, fullname: { required: false, mutable: true } },
      // Length matters more than symbol rules, so only the length is required.
      passwordPolicy: {
        minLength: 10,
        requireLowercase: false,
        requireUppercase: false,
        requireDigits: false,
        requireSymbols: false,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      // Cognito's own sender: no set-up, but capped at 50 emails a day. Move to SES for more.
      email: cognito.UserPoolEmail.withCognito(),
      // Deleting the pool would lose every user's sign-in identity, so it follows the same rule as the database.
      deletionProtection: retainData,
      removalPolicy: retainData ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    const domain = userPool.addDomain('LoginDomain', {
      cognitoDomain: { domainPrefix: props.authDomainPrefix! },
      managedLoginVersion: cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });

    const identityProviders = [cognito.UserPoolClientIdentityProvider.COGNITO];
    let google: cognito.UserPoolIdentityProviderGoogle | undefined;
    if (props.googleClientId) {
      google = new cognito.UserPoolIdentityProviderGoogle(this, 'Google', {
        userPool,
        clientId: props.googleClientId,
        // A CloudFormation "dynamic reference": the secret is read from Secrets Manager at deploy time
        // and never appears in the template or in our code.
        clientSecretValue: cdk.SecretValue.secretsManager(props.googleSecretName ?? 'patchwork/google-client-secret'),
        scopes: ['openid', 'email', 'profile'],
        attributeMapping: {
          email: cognito.ProviderAttribute.GOOGLE_EMAIL,
          fullname: cognito.ProviderAttribute.GOOGLE_NAME,
          // Without this Cognito marks every Google user's email as unverified, and the server (rightly)
          // refuses to link accounts on an unverified email.
          custom: { email_verified: cognito.ProviderAttribute.other('email_verified') },
        },
      });
      identityProviders.push(cognito.UserPoolClientIdentityProvider.GOOGLE);
    }

    const client = userPool.addClient('Web', {
      userPoolClientName: 'patchwork-server',
      generateSecret: true,
      // ALLOW_USER_AUTH is what lets the hosted page offer a choice of methods (code, password).
      authFlows: { user: true, userSrp: true },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: siteUrls.map((u) => `${u}/api/auth/oidc/callback`),
        logoutUrls: siteUrls.map((u) => `${u}/`),
      },
      supportedIdentityProviders: identityProviders,
      // Same answer for unknown users as known ones, so the form cannot be used to find out who has an account.
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      // The server only needs these tokens for a moment, at sign-in, so keep them short-lived.
      idTokenValidity: cdk.Duration.minutes(5),
      accessTokenValidity: cdk.Duration.minutes(5),
      refreshTokenValidity: cdk.Duration.hours(1),
    });
    if (google) client.node.addDependency(google);

    // Managed login shows nothing for a client until it has a branding style. This seeds Cognito's
    // default look; refine it in the console's branding designer.
    new cognito.CfnManagedLoginBranding(this, 'LoginBranding', {
      userPoolId: userPool.userPoolId,
      clientId: client.userPoolClientId,
      useCognitoProvidedValues: true,
    }).node.addDependency(domain);

    // ECS injects the client secret into the container from Secrets Manager; it is never in the template text.
    const clientSecret = new secretsmanager.Secret(this, 'OidcClientSecret', {
      description: 'Cognito app client secret used by the Patchwork server',
      secretStringValue: client.userPoolClientSecret,
    });

    return { userPool, client, clientSecret, domainUrl: domain.baseUrl() };
  }
}
