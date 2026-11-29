const fs = require('fs');
const path = require('path');
function hostedUrl(folder) {
  const file = path.join(folder, 'hosted-server.json');
  if (!fs.existsSync(file)) return null;
  const url = new URL(JSON.parse(fs.readFileSync(file, 'utf8')).url);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('The hosted shop address must be a valid HTTPS website origin');
  return url.origin;
}
module.exports = { hostedUrl };
