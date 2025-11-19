import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import express from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const distFolder = join(__dirname, '../dist/beautify-csv/browser');

const app = express();

app.use(express.static(distFolder, { maxAge: '1y' }));

// SSR routes will be handled by the app
app.use((req, res) => {
  res.sendFile(join(distFolder, 'index.html'));
});

export { app };
