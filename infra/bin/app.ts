import * as cdk from 'aws-cdk-lib';
import { PatchworkStack } from '../lib/patchwork-stack';

const app = new cdk.App();

// Optional settings: `npx cdk deploy -c desiredCount=2 -c retainData=false`
const desiredCount = app.node.tryGetContext('desiredCount');
const retainData = app.node.tryGetContext('retainData');
const backupDays = app.node.tryGetContext('backupDays');
const maxStorageGiB = app.node.tryGetContext('maxStorageGiB');
const customDomain = app.node.tryGetContext('customDomain');
const authDomainPrefix = app.node.tryGetContext('authDomainPrefix');
const googleClientId = app.node.tryGetContext('googleClientId');
const googleSecretName = app.node.tryGetContext('googleSecretName');

new PatchworkStack(app, 'Patchwork', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
  desiredCount: desiredCount === undefined ? undefined : Number(desiredCount),
  retainData: retainData === undefined ? undefined : String(retainData) !== 'false',
  backupRetentionDays: backupDays === undefined ? undefined : Number(backupDays),
  maxStorageGiB: maxStorageGiB === undefined ? undefined : Number(maxStorageGiB),
  customDomain: customDomain === undefined ? undefined : String(customDomain),
  authDomainPrefix: authDomainPrefix === undefined ? undefined : String(authDomainPrefix),
  googleClientId: googleClientId === undefined ? undefined : String(googleClientId),
  googleSecretName: googleSecretName === undefined ? undefined : String(googleSecretName),
});
