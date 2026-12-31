import * as path from 'node:path';
import * as cdk from 'aws-cdk-lib';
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
      maxAllocatedStorage: 100,
      storageEncrypted: true,
      publiclyAccessible: false,
      multiAz: false, // flip on for production-grade availability (roughly doubles the DB cost)
      backupRetention: cdk.Duration.days(7),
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
        APP_ORIGIN: `https://${cdn.distributionDomainName}`,
        COOKIE_SECURE: 'true',
        // client -> CloudFront -> ALB -> app: two proxies sit in front of us.
        TRUST_PROXY: '2',
      },
      // Credentials are injected by ECS from Secrets Manager at start; they are never in the template.
      secrets: {
        DB_HOST: ecs.Secret.fromSecretsManager(dbSecret, 'host'),
        DB_PORT: ecs.Secret.fromSecretsManager(dbSecret, 'port'),
        DB_NAME: ecs.Secret.fromSecretsManager(dbSecret, 'dbname'),
        DB_USER: ecs.Secret.fromSecretsManager(dbSecret, 'username'),
        DB_PASSWORD: ecs.Secret.fromSecretsManager(dbSecret, 'password'),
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

    new cdk.CfnOutput(this, 'SiteUrl', { value: `https://${cdn.distributionDomainName}`, description: 'Open this' });
    new cdk.CfnOutput(this, 'DatabaseSecretArn', { value: dbSecret.secretArn });
    new cdk.CfnOutput(this, 'ClusterName', { value: cluster.clusterName });
    new cdk.CfnOutput(this, 'ServiceName', { value: service.serviceName });
    new cdk.CfnOutput(this, 'LogGroupName', { value: logGroup.logGroupName });
  }
}
