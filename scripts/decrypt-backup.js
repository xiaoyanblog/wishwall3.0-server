// Decrypt an encrypted Wish Wall backup archive (.zip.enc) back into
// the original zip, using the same BACKUP_ENCRYPTION_KEY that was set
// when the backup was emailed.
//
// Usage:
//   BACKUP_ENCRYPTION_KEY=<64 hex chars> node scripts/decrypt-backup.js <input.zip.enc> [output.zip]
//
// The key can also be passed as the KEY environment variable. If no
// output path is given, ".enc" is stripped from the input name.
const fs = require("fs");
const { decryptBuffer } = require("../lib/backup-crypto");

function main() {
  const input = process.argv[2];
  if (!input) {
    console.error("用法：node scripts/decrypt-backup.js <input.zip.enc> [output.zip]");
    process.exit(1);
  }
  const output = process.argv[3] || input.replace(/\.enc\.zip$/, ".zip").replace(/\.zip\.enc$/, ".zip").replace(/\.enc$/, "");
  const keyHex = process.env.BACKUP_ENCRYPTION_KEY || process.env.KEY || "";
  const plain = decryptBuffer(fs.readFileSync(input), keyHex);
  fs.writeFileSync(output, plain);
  console.log(`已解密：${input} -> ${output}（${plain.length} 字节）`);
}

try {
  main();
} catch (error) {
  console.error(`解密失败：${error.message}`);
  process.exit(1);
}
