import serverless from 'serverless-http';
import { createExpressApp } from '../../server/app.ts';

const app = createExpressApp();

export const handler = serverless(app, {
  binary: [
    'application/octet-stream',
    'application/pdf',
    'multipart/form-data',
    'image/*',
  ],
});
