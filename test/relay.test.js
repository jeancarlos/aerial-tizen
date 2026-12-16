// SPDX-FileCopyrightText: 2026 Jean
// SPDX-License-Identifier: MIT
// How the app finds and starts the relay service, with the TV's launch calls
// and the loopback probe replaced by stand-ins under a virtual clock.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const FILE = path.join(__dirname, '../js/relay.js');
const VIDEO = 'http://sylvan.apple.com/Aerials/2x/Videos/a.mov';

function boot(opts) {
  const tv = { up: false, launches: [], events: [], now: 0 };
  let timers = [];
  const ctx = {
    Date: { now: () => tv.now },
    setTimeout: (fn, ms) => { timers.push({ fn, at: tv.now + ms }); },
    telemetry: (event, fields) => tv.events.push([event, fields]),
    XMLHttpRequest: function () {
      this.open = (method, url) => { assert.strictEqual(url.split('?')[0], 'http://127.0.0.1:18643/ready'); };
      this.send = () => { this.status = tv.up ? 200 : 0; this.onloadend(); };
    },
    tizen: {
      ApplicationControl: function (operation) { this.operation = operation; },
      application: { launchAppControl: (control, id) => tv.launches.push(['appcontrol', control.operation, id]) }
    },
    ...opts
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), ctx, { filename: FILE });
  tv.ctx = ctx;
  tv.advance = ms => {
    const until = tv.now + ms;
    for (;;) {
      const due = timers.filter(t => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter(t => t !== due);
      tv.now = due.at;
      due.fn();
    }
    tv.now = until;
  };
  return tv;
}

{
  const tv = boot();
  tv.up = true;
  let calls = 0;
  tv.ctx.relayEnsure(() => calls++);
  assert.strictEqual(calls, 1, 'a running relay must not delay the video');
  assert.deepStrictEqual(tv.launches, [], 'nor be started again');
  assert.strictEqual(tv.ctx.relayUrl(VIDEO), 'http://127.0.0.1:18643/Aerials/2x/Videos/a.mov');
  assert.strictEqual(tv.ctx.relayUrl('http://192.168.0.2/a.mov'), '', 'only Apple needs the relay');
}

{
  const tv = boot();
  let calls = 0;
  tv.ctx.relayEnsure(() => calls++);
  assert.deepStrictEqual(tv.launches, [['appcontrol', 'http://tizen.org/appcontrol/operation/service', 'AerialScr0.AerialRelay']]);
  assert.strictEqual(tv.ctx.relayUrl(VIDEO), '', 'no video may be sent to a relay that is not up');
  tv.advance(900);
  assert.strictEqual(calls, 0, 'the video waits for the service');
  assert.strictEqual(tv.launches.length, 1, 'which is given time to start');
  tv.up = true;
  tv.advance(1000);
  assert.strictEqual(calls, 1);
  assert.ok(tv.ctx.relayUrl(VIDEO));

  tv.up = false;
  tv.ctx.relayEnsure(() => calls++);
  assert.strictEqual(tv.launches.length, 2, 'a relay the TV killed must be started again');
}

{
  const started = [];
  const tv = boot({ WrtService: function (id) { this.start = () => { started.push(id); return Promise.reject(new Error('no')); }; } });
  tv.ctx.relayEnsure(() => {});
  assert.deepStrictEqual(started, ['AerialScr0.AerialRelay'], 'a TV with wrt:service must be asked through it');
  assert.deepStrictEqual(tv.launches, []);
  tv.advance(4000);
  assert.strictEqual(tv.launches.length, 1, 'and the older call tried when that does not work');
}

{
  const tv = boot();
  let calls = 0;
  tv.ctx.relayEnsure(() => calls++);
  tv.advance(60000);
  assert.strictEqual(calls, 1, 'a TV that cannot start the relay must still get its video');
  assert.strictEqual(tv.ctx.relayUrl(VIDEO), '');
  assert.strictEqual(tv.events.filter(([e]) => e === 'relay_unavailable').length, 1);
  const launches = tv.launches.length;
  tv.ctx.relayEnsure(() => calls++);
  assert.strictEqual(calls, 2, 'and wait for it only once');
  assert.strictEqual(tv.launches.length, launches);
}

{
  const tv = boot();
  const calls = [];
  tv.ctx.relayEnsure(() => calls.push('first'));
  tv.ctx.relayEnsure(() => calls.push('second'));
  assert.strictEqual(tv.launches.length, 1, 'rapid skips must share one start');
  tv.up = true;
  tv.advance(1000);
  assert.deepStrictEqual(calls, ['second'], 'and only the last video is worth starting');
}

{
  const tv = boot({ tizen: { application: {} } });
  let calls = 0;
  tv.ctx.relayEnsure(() => calls++);
  assert.strictEqual(calls, 1, 'the browser demo has no services and must not wait');
}

{
  const tv = boot();
  tv.ctx.tizen.application.launchAppControl = () => { throw new Error('SecurityError'); };
  let calls = 0;
  tv.ctx.relayEnsure(() => calls++);
  tv.advance(60000);
  assert.strictEqual(calls, 1, 'a refused launch must not break playback');
}

console.log('relay tests passed');
