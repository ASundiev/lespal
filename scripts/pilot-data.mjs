import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { backup } from 'node:sqlite';
import { hashPassword, isEmail, normalizeEmail } from '../server/accounts.mjs';
import { openStore } from '../server/store.mjs';

process.umask(0o077);
const [command, argument] = process.argv.slice(2);
const dbPath = resolve(process.env.LESPAL_DB ?? 'private/lespal.sqlite');
const accountPath = resolve(process.env.LESPAL_ACCOUNTS ?? 'private/accounts.json');

if (command === 'account') {
    const email = normalizeEmail(argument);
    if (!isEmail(email)) throw new Error('Specify the account email.');
    mkdirSync(dirname(accountPath), { recursive: true, mode: 0o700 });
    const accounts = existsSync(accountPath) ? JSON.parse(readFileSync(accountPath, 'utf8')) : {};
    if (!Object.hasOwn(accounts, email) && Object.keys(accounts).length >= 2) {
        throw new Error('The library already has two accounts.');
    }
    const password = randomBytes(24).toString('base64url');
    accounts[email] = await hashPassword(password);
    const temporary = `${accountPath}.${randomBytes(8).toString('hex')}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(accounts, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, accountPath);
    if (existsSync(dbPath)) {
        const store = openStore(dbPath);
        store.revokeAccountSessions(email);
        store.db.close();
    }
    console.log(password);
} else if (command === 'import' && argument) {
    const snapshot = JSON.parse(readFileSync(argument, 'utf8'));
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
    const store = openStore(dbPath);
    chmodSync(dbPath, 0o600);
    try {
        console.log(JSON.stringify(store.importSnapshot(snapshot)));
    } finally {
        store.db.close();
    }
} else if (command === 'backup' && argument) {
    if (!existsSync(dbPath)) throw new Error('The source database does not exist.');
    const destination = resolve(argument);
    const store = openStore(dbPath);
    let created = false;
    try {
        writeFileSync(destination, '', { flag: 'wx', mode: 0o600 });
        created = true;
        await backup(store.db, destination);
        console.log(destination);
    } catch (error) {
        if (created) unlinkSync(destination);
        throw error;
    } finally {
        store.db.close();
    }
} else {
    throw new Error('Usage: node scripts/pilot-data.mjs account <email> | import <snapshot.json> | backup <database.sqlite>');
}
