// Creates the first Super Admin. Run: npm run seed:admin
// Prompts for name, email and password (password input is hidden). Nothing is written to disk.
import readline from 'node:readline';
import bcrypt from 'bcryptjs';
import { env } from '../src/config/env.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { Admin } from '../src/models/Admin.js';
import { email as emailSchema, password as passwordSchema } from '../src/validators/auth.js';

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => {
        if (s.includes(question)) rl.output.write(s);
        else if (s === '\r\n' || s === '\n') rl.output.write(s);
        else rl.output.write('*');
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

async function main() {
  await connectDB();
  if (await Admin.exists({ role: 'super_admin' })) {
    console.log('A Super Admin already exists. Use the admin dashboard to add more admins.');
    return;
  }
  const name = (await ask('Name: ')) || 'Super Admin';
  const email = emailSchema.parse(await ask('Email: '));
  const pw = await ask('Password (min 8, letters + numbers): ', { hidden: true });
  passwordSchema.parse(pw);
  const confirm = await ask('Confirm password: ', { hidden: true });
  if (pw !== confirm) throw new Error('Passwords do not match');

  await Admin.create({ name, email, role: 'super_admin', passwordHash: await bcrypt.hash(pw, env.BCRYPT_ROUNDS) });
  console.log(`Super Admin created for ${email}.`);
}

main()
  .catch((err) => {
    console.error('Failed:', err.issues?.[0]?.message || err.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
