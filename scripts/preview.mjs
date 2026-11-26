import { createServer } from 'node:http';
import { createHandler } from '../lib/index.js';
const port = Number(process.env.PORT || 4174);
const handler = createHandler();
createServer((req, res) => {
  if (req.url === '/') { res.writeHead(302, { Location: '/contract-stamp/' }).end(); return; }
  handler(req, res);
}).listen(port, '127.0.0.1', () => console.log(`合同盖章：http://127.0.0.1:${port}/contract-stamp/`));
