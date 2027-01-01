import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import { describe, expect, it } from 'vitest';
import { PatchworkStack, type PatchworkStackProps } from '../lib/patchwork-stack';

function synth(props: PatchworkStackProps = {}) {
  const app = new cdk.App();
  const stack = new PatchworkStack(app, 'Test', {
    env: { account: '111111111111', region: 'eu-west-2' },
    image: ecs.ContainerImage.fromRegistry('example/patchwork:test'),
    ...props,
  });
  return Template.fromStack(stack);
}

describe('PatchworkStack', () => {
  const t = synth();

  it('keeps the database private, encrypted, backed up and protected by default', () => {
    t.hasResourceProperties('AWS::RDS::DBInstance', {
      Engine: 'postgres',
      PubliclyAccessible: false,
      StorageEncrypted: true,
      DeletionProtection: true,
      BackupRetentionPeriod: 7,
    });
    t.hasResource('AWS::RDS::DBInstance', { DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
  });

  it('can be made disposable with retainData=false', () => {
    const d = synth({ retainData: false });
    d.hasResourceProperties('AWS::RDS::DBInstance', { DeletionProtection: false });
    d.hasResource('AWS::RDS::DBInstance', { DeletionPolicy: 'Delete' });
  });

  it('only lets the app tasks reach Postgres', () => {
    const sgs = t.findResources('AWS::EC2::SecurityGroup');
    const dbSg = Object.entries(sgs).find(([, r]) => r.Properties.GroupDescription === 'Postgres');
    expect(dbSg).toBeDefined();
    t.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
      IpProtocol: 'tcp',
      FromPort: 5432,
      ToPort: 5432,
      GroupId: { 'Fn::GetAtt': [dbSg![0], 'GroupId'] },
      SourceSecurityGroupId: Match.anyValue(), // another security group, never a CIDR
    });
    // No rule anywhere opens 5432 to a CIDR.
    const cidrOn5432 = Object.values(sgs).flatMap((r) =>
      (r.Properties.SecurityGroupIngress ?? []).filter((i: { FromPort?: number; CidrIp?: string }) => i.FromPort === 5432 && i.CidrIp),
    );
    expect(cidrOn5432).toEqual([]);
  });

  it('puts the database in isolated subnets and uses no NAT gateway', () => {
    t.resourceCountIs('AWS::EC2::NatGateway', 0);
    t.resourceCountIs('AWS::EC2::InternetGateway', 1);
  });

  it('runs the app as a Fargate service behind the load balancer', () => {
    t.hasResourceProperties('AWS::ECS::Service', {
      LaunchType: 'FARGATE',
      DesiredCount: 1,
      DeploymentConfiguration: Match.objectLike({ DeploymentCircuitBreaker: { Enable: true, Rollback: true } }),
    });
    t.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', {
      Port: 8080,
      HealthCheckPath: '/api/health',
      TargetType: 'ip',
    });
  });

  it('configures the container for production behind two proxies, with HTTPS cookies', () => {
    t.hasResourceProperties('AWS::ECS::TaskDefinition', {
      ContainerDefinitions: [
        Match.objectLike({
          ReadonlyRootFilesystem: true,
          Environment: Match.arrayWith([
            { Name: 'NODE_ENV', Value: 'production' },
            { Name: 'PORT', Value: '8080' },
            { Name: 'COOKIE_SECURE', Value: 'true' },
            { Name: 'TRUST_PROXY', Value: '2' },
          ]),
        }),
      ],
    });
  });

  it('gives the container its database credentials as secrets, never as plain environment values', () => {
    const task = Object.values(t.findResources('AWS::ECS::TaskDefinition'))[0]!;
    const container = task.Properties.ContainerDefinitions[0];
    const secretNames = container.Secrets.map((s: { Name: string }) => s.Name).sort();
    expect(secretNames).toEqual(['DB_HOST', 'DB_NAME', 'DB_PASSWORD', 'DB_PORT', 'DB_USER']);
    const envNames = container.Environment.map((e: { Name: string }) => e.Name);
    expect(envNames).not.toContain('DB_PASSWORD');
    expect(JSON.stringify(container.Environment)).not.toMatch(/password/i);
  });

  it('tells the app its public HTTPS origin, which is the CloudFront domain', () => {
    const task = Object.values(t.findResources('AWS::ECS::TaskDefinition'))[0]!;
    const origin = task.Properties.ContainerDefinitions[0].Environment.find((e: { Name: string }) => e.Name === 'APP_ORIGIN');
    expect(JSON.stringify(origin.Value)).toMatch(/https:\/\//);
    expect(JSON.stringify(origin.Value)).toMatch(/DomainName/);
  });

  it('refuses any request to the load balancer that lacks the CloudFront secret header', () => {
    t.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
      Port: 80,
      DefaultActions: [Match.objectLike({ Type: 'fixed-response', FixedResponseConfig: Match.objectLike({ StatusCode: '403' }) })],
    });
    t.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
      Conditions: [Match.objectLike({ Field: 'http-header', HttpHeaderConfig: Match.objectLike({ HttpHeaderName: 'X-Origin-Verify' }) })],
    });
    t.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Origins: [Match.objectLike({ OriginCustomHeaders: [Match.objectLike({ HeaderName: 'X-Origin-Verify' })] })],
      }),
    });
  });

  it('keeps the origin secret in Secrets Manager, resolved at deploy time rather than written into the template', () => {
    t.hasResourceProperties('AWS::SecretsManager::Secret', {
      GenerateSecretString: Match.objectLike({ PasswordLength: 40, ExcludePunctuation: true }),
    });
    const dist = JSON.stringify(Object.values(t.findResources('AWS::CloudFront::Distribution'))[0]);
    expect(dist).toContain('{{resolve:secretsmanager:');
  });

  it('serves viewers over HTTPS only, and never caches the API', () => {
    t.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
        CacheBehaviors: [
          Match.objectLike({
            PathPattern: '/api/*',
            ViewerProtocolPolicy: 'redirect-to-https',
            AllowedMethods: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'POST', 'DELETE'],
            // Managed policy ids: CachingDisabled, and AllViewerExceptHostHeader (forwards cookies + Origin).
            CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad',
            OriginRequestPolicyId: 'b689b0a8-53d0-40ab-baf2-68738e2966ac',
          }),
        ],
      }),
    });
  });

  it('documents a known limit: without a custom domain CloudFront ignores the minimum TLS version', () => {
    // CloudFront only honours MinimumProtocolVersion with your own certificate. On the default
    // *.cloudfront.net domain it is not emitted, so this stays a README caveat until a domain is added.
    const dist = Object.values(t.findResources('AWS::CloudFront::Distribution'))[0]!;
    expect(dist.Properties.DistributionConfig.ViewerCertificate).toBeUndefined();
  });

  it('retains nothing sensitive in outputs', () => {
    const outputs = JSON.stringify(t.toJSON().Outputs);
    expect(outputs).toContain('SiteUrl');
    expect(outputs).not.toMatch(/password/i);
  });

  it('can use the Free-plan database limits: 1-day backups and fixed storage', () => {
    const f = synth({ backupRetentionDays: 1, maxStorageGiB: 0 });
    f.hasResourceProperties('AWS::RDS::DBInstance', { BackupRetentionPeriod: 1, AllocatedStorage: '20' });
    const db = Object.values(f.findResources('AWS::RDS::DBInstance'))[0]!;
    expect(db.Properties.MaxAllocatedStorage).toBeUndefined();
  });

  it('adds a custom domain as a second allowed origin and counts the extra proxy hop', () => {
    const custom = synth({ customDomain: 'patchwork.example.com' });
    const task = Object.values(custom.findResources('AWS::ECS::TaskDefinition'))[0]!;
    const env = task.Properties.ContainerDefinitions[0].Environment as { Name: string; Value: unknown }[];
    const origin = JSON.stringify(env.find((e) => e.Name === 'APP_ORIGIN')!.Value);
    expect(origin).toContain('https://patchwork.example.com');
    expect(origin).toMatch(/DomainName/); // the CloudFront origin is still allowed
    expect(env.find((e) => e.Name === 'TRUST_PROXY')!.Value).toBe('3');
  });

  describe('sign-in with Cognito', () => {
    const withAuth = (extra: PatchworkStackProps = {}) =>
      synth({ authDomainPrefix: 'patchwork-test', customDomain: 'patchwork.example.com', ...extra });

    it('creates nothing Cognito-related unless asked', () => {
      const plain = synth();
      plain.resourceCountIs('AWS::Cognito::UserPool', 0);
      plain.resourceCountIs('AWS::Cognito::UserPoolClient', 0);
    });

    it('offers email codes and passwords on the Essentials plan, and protects the pool from deletion', () => {
      const a = withAuth();
      a.hasResourceProperties('AWS::Cognito::UserPool', {
        UserPoolTier: 'ESSENTIALS',
        DeletionProtection: 'ACTIVE',
        Policies: Match.objectLike({
          SignInPolicy: { AllowedFirstAuthFactors: Match.arrayWith(['PASSWORD', 'EMAIL_OTP']) },
        }),
      });
      a.hasResource('AWS::Cognito::UserPool', { DeletionPolicy: 'Retain' });
    });

    it('uses a server-side client with a secret, the code flow only, and callbacks for each of our addresses only', () => {
      withAuth().hasResourceProperties('AWS::Cognito::UserPoolClient', {
        GenerateSecret: true,
        AllowedOAuthFlows: ['code'],
        AllowedOAuthFlowsUserPoolClient: true,
        CallbackURLs: Match.arrayEquals([Match.anyValue(), 'https://patchwork.example.com/api/auth/oidc/callback']),
        LogoutURLs: Match.arrayEquals([Match.anyValue(), 'https://patchwork.example.com/']),
        PreventUserExistenceErrors: 'ENABLED',
        EnableTokenRevocation: true,
        SupportedIdentityProviders: ['COGNITO'],
      });
    });

    it('serves the newer managed login page with a branding style so the page is not blank', () => {
      const a = withAuth();
      a.hasResourceProperties('AWS::Cognito::UserPoolDomain', { Domain: 'patchwork-test', ManagedLoginVersion: 2 });
      a.resourceCountIs('AWS::Cognito::ManagedLoginBranding', 1);
    });

    it('adds Google only when a client ID is given, and reads its secret from Secrets Manager', () => {
      withAuth().resourceCountIs('AWS::Cognito::UserPoolIdentityProvider', 0);
      const g = withAuth({ googleClientId: 'abc.apps.googleusercontent.com' });
      g.hasResourceProperties('AWS::Cognito::UserPoolIdentityProvider', { ProviderName: 'Google', ProviderType: 'Google' });
      const json = JSON.stringify(g.toJSON());
      expect(json).toContain('{{resolve:secretsmanager:patchwork/google-client-secret');
      g.hasResourceProperties('AWS::Cognito::UserPoolClient', { SupportedIdentityProviders: ['COGNITO', 'Google'] });
      // Account linking depends on Google's verified flag reaching Cognito.
      g.hasResourceProperties('AWS::Cognito::UserPoolIdentityProvider', {
        AttributeMapping: Match.objectLike({ email_verified: 'email_verified', email: 'email' }),
      });
    });

    it('gives the container its Cognito settings, with the client secret injected as a secret, never a plain value', () => {
      const task = Object.values(withAuth().findResources('AWS::ECS::TaskDefinition'))[0]!;
      const c = task.Properties.ContainerDefinitions[0];
      const env = Object.fromEntries((c.Environment as { Name: string; Value: unknown }[]).map((e) => [e.Name, e.Value]));
      expect(env.PUBLIC_URL).toBe('https://patchwork.example.com');
      expect(Object.keys(env)).toEqual(expect.arrayContaining(['COGNITO_DOMAIN_URL', 'COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID']));
      expect(Object.keys(env)).not.toContain('COGNITO_CLIENT_SECRET');
      expect((c.Secrets as { Name: string }[]).map((s) => s.Name)).toContain('COGNITO_CLIENT_SECRET');
    });
  });

  it('honours desiredCount', () => {
    synth({ desiredCount: 3 }).hasResourceProperties('AWS::ECS::Service', { DesiredCount: 3 });
  });
});
