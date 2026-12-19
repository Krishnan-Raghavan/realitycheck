import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const packageJsonPath = path.resolve(currentDir, '../../package.json');
const webDistDir = path.resolve(currentDir, '../web');

function readVersion(): string {
  const raw = fs.readFileSync(packageJsonPath, 'utf-8');
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'version' in parsed &&
    typeof parsed.version === 'string'
  ) {
    return parsed.version;
  }
  return '0.0.0';
}

export const VERSION = readVersion();

export function createApp(): express.Express {
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok', version: VERSION });
  });

  if (fs.existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/')) {
        res.sendFile(path.join(webDistDir, 'index.html'));
        return;
      }
      next();
    });
  }

  return app;
}

export const app = createApp();

const isEntrypoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const rawPort = process.env.PORT;
  const parsedPort = rawPort !== undefined ? Number(rawPort) : 3000;
  const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

  app.listen(port, '0.0.0.0', () => {
    console.log(`RealityCheck API listening on port ${port}`);
  });
}
