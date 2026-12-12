const fs = require('node:fs');
const path = require('node:path');

// Set NYXARIS_DATA_DIR to a persistent hosting directory if the host provides one.
// Otherwise data/database.json stays inside the project folder and must be kept during updates.
const dir = process.env.NYXARIS_DATA_DIR
  ? path.resolve(process.env.NYXARIS_DATA_DIR)
  : path.join(__dirname, '..', 'data');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, 'database.json');
const backupFile = path.join(dir, 'database.json.bak');
const defaults = {
  warnings:{}, economy:{}, inviteCounts:{}, inviteUses:{}, keys:{}, tickets:{}, admins:[],
  maintenance:false, flowSettings:{}, flowProjects:{}, activeFlowProjects:{}, buyerKeys:{},
  buyerSettings:{}, buyerTranscriptChannels:{}, hwidTrackingChannels:{}, hwidEvents:{}, ticketPanels:{}, discountPanels:{}, afk:{}, commandGrants:{}
};

function parseDatabase(target) {
  const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Database root must be a JSON object.');
  return { ...structuredClone(defaults), ...parsed };
}

function read() {
  if (!fs.existsSync(file)) {
    // Recover automatically if the main database was accidentally removed during an update.
    if (fs.existsSync(backupFile)) {
      try {
        const recovered = parseDatabase(backupFile);
        fs.writeFileSync(file, JSON.stringify(recovered, null, 2));
        console.warn('[NYXARIS] Restored database.json from database.json.bak.');
        return recovered;
      } catch (error) {
        console.error('[NYXARIS] Database backup could not be restored:', error);
      }
    }
    fs.writeFileSync(file, JSON.stringify(defaults, null, 2));
    return structuredClone(defaults);
  }

  try {
    return parseDatabase(file);
  } catch (error) {
    const corruptFile = `${file}.corrupt-${Date.now()}`;
    try { fs.copyFileSync(file, corruptFile); } catch {}
    if (fs.existsSync(backupFile)) {
      try {
        const recovered = parseDatabase(backupFile);
        fs.writeFileSync(file, JSON.stringify(recovered, null, 2));
        console.error(`[NYXARIS] Main database was invalid; restored backup. Corrupt copy: ${corruptFile}`, error);
        return recovered;
      } catch (backupError) {
        console.error('[NYXARIS] Database backup was also invalid:', backupError);
      }
    }
    console.error(`[NYXARIS] Database was invalid and no valid backup was available. Corrupt copy: ${corruptFile}`, error);
    return structuredClone(defaults);
  }
}

const db = read();
if (!fs.existsSync(backupFile) && fs.existsSync(file)) {
  try { fs.copyFileSync(file, backupFile); }
  catch (error) { console.error('[NYXARIS] Could not create initial database backup:', error.message); }
}
function save() {
  const temp = `${file}.tmp`;
  const serialized = JSON.stringify(db, null, 2);
  fs.writeFileSync(temp, serialized);
  // Keep the backup in sync with the exact latest committed database snapshot.
  try { fs.copyFileSync(temp, backupFile); }
  catch (error) { console.error('[NYXARIS] Could not refresh database backup:', error.message); }
  fs.renameSync(temp, file);
}

module.exports = { db, save };
