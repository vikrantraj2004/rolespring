import { createExpressApp } from '../server/app.ts';

// Keep raw HTTP stream intact so Express json() and raw() multipart PDF handling work on Vercel.
export const config = {
  api: {
    bodyParser: false,
  },
};

const app = createExpressApp();

export default app;
