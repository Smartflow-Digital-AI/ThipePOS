// Finds which COM port the built-in printer is on, with no driver and
// no bridge involved.
//
//   node serial-test.mjs              scan every port at every baud
//   node serial-test.mjs COM4 38400   one port, one baud
//
// Integrated POS terminals (the Hisense HK718 among them) wire the
// receipt printer to an internal COM port rather than USB. Device
// Manager shows "Communications Port (COM1..COM6)" and no printer at
// all, which looks like a missing driver and is not one.
//
// Each attempt prints a slip naming the port and baud that produced
// it, so the answer comes out on paper rather than from guesswork.

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const [argPort, argBaud] = process.argv.slice(2);
const PORTS = argPort ? [argPort] : ['COM1','COM2','COM3','COM4','COM5','COM6'];
const BAUDS = argBaud ? [Number(argBaud)] : [115200, 38400, 19200, 9600];

if (process.platform !== 'win32') {
  console.error('This only works on Windows — COM ports and `mode` are Windows things.');
  process.exit(1);
}

function slip(port, baud) {
  // A COM port defaults to 9600. Sending before configuring produces
  // garbage, which is indistinguishable from a dead printer.
  execFileSync(
    'cmd',
    ['/c','mode',`${port}:`,`BAUD=${baud}`,'PARITY=n','DATA=8','STOP=1',
     'xon=off','octs=off','odsr=off','idsr=off','dtr=on','rts=on','to=off'],
    { windowsHide: true, stdio: 'ignore' }
  );

  const data = Buffer.concat([
    Buffer.from([0x1b, 0x40]),                                     // init
    Buffer.from(`\n\n  *** ${port} @ ${baud} ***\n\n\n\n\n`, 'ascii'),
    Buffer.from([0x1d, 0x56, 0x42, 0x00]),                         // cut
  ]);

  // 'a', not the default 'w' — 'w' asks Windows to truncate first,
  // and a COM port cannot be truncated.
  const fd = fs.openSync(`\\\\.\\${port}`, 'a');
  try {
    fs.writeSync(fd, data, 0, data.length, null);
  } finally {
    fs.closeSync(fd);
  }
}

console.log('Watch the printer. One slip will name the port and baud that worked.\n');

let sent = 0;
for (const port of PORTS) {
  for (const baud of BAUDS) {
    try {
      slip(port, baud);
      sent++;
      console.log(`  sent  ${port} @ ${baud}`);
    } catch (e) {
      console.log(`  skip  ${port} @ ${baud}  (${e.code ?? e.message})`);
    }
  }
}

console.log(
  sent === 0
    ? '\nNothing could be opened. Check Device Manager > Ports (COM & LPT).'
    : `\n${sent} attempt(s) sent. Read the slip that came out, then put that` +
      `\nport and baud into bridge.config.json:` +
      `\n\n  "transport": "serial",` +
      `\n  "serial": "COM4",` +
      `\n  "baud": 38400\n`
);
