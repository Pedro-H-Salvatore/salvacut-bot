'use strict';
const fs = require('node:fs');
const path = require('node:path');
function loadLocalEnv(directory = __dirname) {
  const filename = path.join(directory, '.env');
  if (!fs.existsSync(filename)) return false;
  try { process.loadEnvFile(filename); }
  catch { throw new Error('Não foi possível ler telegram/.env. Confira o arquivo e suas permissões.'); }
  return true;
}
module.exports = { loadLocalEnv };
