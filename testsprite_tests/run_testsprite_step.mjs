import { spawn } from 'child_process';
import readline from 'readline';

const apiKey = 'sk-member-IUuqfeL90uFRCK9IIYTzD0Y9rtBFZWCe5sKSwMyMGSo';
const projectPath = 'D:\\skorasoft sites\\skoracare_old';
const projectName = 'skoracare_old';
const indexJs = 'C:\\Users\\rajat\\AppData\\Local\\npm-cache\\_npx\\8ddf6bea01b2519d\\node_modules\\@testsprite\\testsprite-mcp\\dist\\index.js';

console.log('Starting TestSprite MCP server...');

const child = spawn(process.execPath, [indexJs], {
  env: {
    ...process.env,
    API_KEY: apiKey,
    API_URL: 'https://api.testsprite.com',
  },
  stdio: ['pipe', 'pipe', 'inherit'],
});

const rl = readline.createInterface({ input: child.stdout });

let callId = 1;
const pending = new Map();

rl.on('line', (line) => {
  if (!line.trim()) return;
  try {
    const msg = JSON.parse(line);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(msg.error);
      else resolve(msg.result);
    }
  } catch (err) {
    console.log('[stdout-raw]', line);
  }
});

function send(method, params) {
  const id = callId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    child.stdin.write(payload + '\n');
  });
}

function notify(method, params) {
  const payload = JSON.stringify({ jsonrpc: '2.0', method, params });
  child.stdin.write(payload + '\n');
}

async function main() {
  const targetTool = process.argv[2] || 'testsprite_check_account_info';
  let targetArgs = { projectPath, projectName };

  if (targetTool === 'testsprite_generate_code_and_execute') {
    targetArgs = {
      projectPath,
      projectName,
      serverMode: 'development',
      additionalInstruction: '',
      testIds: [],
    };
  }

  if (process.argv[3]) {
    try {
      targetArgs = { ...targetArgs, ...JSON.parse(process.argv[3]) };
    } catch {
      // ignore
    }
  }

  console.log('Sending initialize...');
  const initRes = await send('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'cli-runner', version: '1.0' },
  });
  console.log('Init response:', JSON.stringify(initRes).slice(0, 100));

  notify('notifications/initialized');

  console.log(`Calling tool: ${targetTool} with args:`, targetArgs);
  const toolRes = await send('tools/call', {
    name: targetTool,
    arguments: targetArgs,
  });

  console.log('Tool Result:\n', JSON.stringify(toolRes, null, 2));

  child.kill();
  process.exit(0);
}

main().catch((err) => {
  console.error('Error:', err);
  child.kill();
  process.exit(1);
});
