// 曰：Worker 之門，唯交 handler。
import { EmailMessage } from 'cloudflare:email';
import { createEmailHandler } from './handler.js';

export default {
  email: createEmailHandler(EmailMessage),
};
