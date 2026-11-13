import { createInterface } from "node:readline";
import { hashPassword } from "better-auth/crypto";

const MIN_LENGTH = 16;

function ask(question) {
  if (!process.stdin.isTTY) {
    return new Promise((resolvePassword) => {
      let input = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => (input += chunk));
      process.stdin.on("end", () => resolvePassword(input.replace(/\r?\n$/, "")));
    });
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (text) => {
    if (text.startsWith(question)) process.stdout.write(question);
  };
  return new Promise((resolvePassword) =>
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolvePassword(answer);
    }),
  );
}

const password = await ask("Service account password: ");
if (password.length < MIN_LENGTH) {
  console.error(`The password must be at least ${MIN_LENGTH} characters.`);
  process.exit(1);
}
if (process.stdin.isTTY && (await ask("Repeat the password: ")) !== password) {
  console.error("The passwords do not match.");
  process.exit(1);
}
console.log(`SERVICE_ACCOUNT_PASSWORD_HASH=${await hashPassword(password)}`);
