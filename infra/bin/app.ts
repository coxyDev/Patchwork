import * as cdk from 'aws-cdk-lib';
import { PatchworkStack } from '../lib/patchwork-stack';

const app = new cdk.App();

// Optional settings: `npx cdk deploy -c desiredCount=2 -c retainData=false`
const desiredCount = app.node.tryGetContext('desiredCount');
const retainData = app.node.tryGetContext('retainData');

new PatchworkStack(app, 'Patchwork', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
  desiredCount: desiredCount === undefined ? undefined : Number(desiredCount),
  retainData: retainData === undefined ? undefined : String(retainData) !== 'false',
});
