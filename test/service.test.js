// SPDX-FileCopyrightText: 2026 Jean
// SPDX-License-Identifier: MIT
// The relay service, driven over a real loopback socket. Only the hop to Apple
// is replaced, by a local http server that records what it was asked for.
const { Buffer } = require('buffer');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const assert = require('assert');
const { X509Certificate } = require('crypto');

const DIR = '/Aerials/2x/Videos/';
const VIDEO = DIR + 'a_SDR_4K_HEVC.mov';

// ── A movie laid out the way Apple's are: the index comes last ──

const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const atom = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type), body]);
};
const FTYP = atom('ftyp', Buffer.from('qt  0000qt  '));
const WIDE = atom('wide');
const SAMPLES = ['first-sample', 'second-sample', 'third-sample'];
const DATA_AT = FTYP.length + WIDE.length + 8;
const OFFSETS = SAMPLES.map((_, i) => DATA_AT + SAMPLES.slice(0, i).join('').length);
const trak = table => atom('trak', atom('tkhd', Buffer.alloc(4)), atom('mdia', atom('minf', atom('stbl', table))));
const index = (offsets, pad) => atom('moov',
  trak(atom('stco', u32(0), u32(offsets.length), ...offsets.map(u32))),
  trak(atom('co64', u32(0), u32(offsets.length), ...offsets.map(n => Buffer.concat([u32(0), u32(n)])))),
  atom('udta', Buffer.alloc(pad || 0)));
const MDAT = atom('mdat', Buffer.from(SAMPLES.join('')));
const MOVIE = Buffer.concat([FTYP, WIDE, MDAT, index(OFFSETS)]);
const SHIFT = index(OFFSETS).length;
const PLAYABLE = Buffer.concat([FTYP, index(OFFSETS.map(n => n + SHIFT)), WIDE, MDAT]);

const LONG = Buffer.concat([FTYP, WIDE, atom('mdat', Buffer.alloc(24 * 1024 * 1024, 'frame')), index(OFFSETS)]);
const FILES = {
  'idle.mov': LONG,
  'indexed.mov': PLAYABLE,
  'odd.mov': Buffer.from('not a movie at all, but still what Apple sent for this address, as it is'),
  'tail.mov': Buffer.concat([MOVIE, atom('free', Buffer.alloc(8))]),
  'huge.mov': Buffer.concat([FTYP, WIDE, MDAT, index(OFFSETS, 5 * 1024 * 1024)]),
  'short.mov': Buffer.concat([FTYP, WIDE, MDAT, atom('moov', atom('trak', atom('mdia', atom('minf', atom('stbl', atom('stco'))))))]),
  'lying.mov': Buffer.concat([FTYP, WIDE, MDAT, atom('moov', atom('trak', atom('mdia', atom('minf', atom('stbl', atom('stco', u32(0), u32(9999)))))))])
};

// ── Apple ──

const asked = [];
let options = null;
let upstreamDown = false;
let upstreamClosed = null;

const apple = http.createServer((req, res) => {
  const name = req.url.slice(DIR.length);
  const file = FILES[name] || MOVIE;
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  const from = range ? +range[1] : 0;
  const to = range && range[2] ? Math.min(+range[2], file.length - 1) : file.length - 1;
  asked.push({ method: req.method, url: req.url, range: req.headers.range });
  if (name === 'silent.mov') return;
  const headers = { 'content-type': 'video/quicktime', 'content-length': to - from + 1, 'accept-ranges': 'bytes', 'set-cookie': 'a=b' };
  if (range) headers['content-range'] = 'bytes ' + from + '-' + to + '/' + file.length;
  const body = file.subarray(from, to + 1);
  const streaming = from === FTYP.length;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD') return void res.end();
  const firstTime = asked.filter(request => request.url === req.url && request.range === req.headers.range).length === 1;
  if ((name === 'flaky.mov' || (name === 'blip.mov' && firstTime)) && from === MOVIE.length - SHIFT) return void res.write(body.subarray(0, 4), () => res.destroy());
  if (name === 'idle.mov' && to - from > 1000000) {
    // Apple's patience with a viewer that is not reading, in miniature.
    const drop = setTimeout(() => res.destroy(), 150);
    res.on('finish', () => clearTimeout(drop));
  }
  if (from >= FTYP.length && from < MOVIE.length - SHIFT) {
    if (name === 'cut.mov') return void res.write(body.subarray(0, 4), () => res.destroy());
    if (name === 'dead.mov') return void res.write('', () => { res.flushHeaders(); setTimeout(() => res.destroy(), 20); });
  }
  if (streaming && name === 'paused.mov') {
    res.write(body.subarray(0, 4));
    return void setTimeout(() => res.end(body.subarray(4)), 400);
  }
  if (streaming && name === 'endless.mov') {
    res.on('close', () => upstreamClosed());
    return void res.write(body.subarray(0, 4));
  }
  res.end(body);
});

https.request = (opts, done) => {
  options = opts;
  const req = http.request({ host: '127.0.0.1', port: upstreamDown ? 1 : apple.address().port, path: opts.path, method: opts.method, headers: opts.headers }, done);
  // The service's patience, a hundred times shorter.
  const setTimeoutFor = req.setTimeout.bind(req);
  req.setTimeout = (ms, fn) => setTimeoutFor(ms / 100, fn);
  return req;
};

// Node 4 on the TV drops a silent socket after two minutes; newer ones never do.
const createServer = http.createServer;
http.createServer = handler => {
  const server = createServer(handler);
  server.setTimeout(200);
  return server;
};

const service = require('../service/relay.js');

process.on('warning', warning => { throw warning; });
setTimeout(() => { console.error('service tests hung'); process.exit(1); }, 20000).unref();

const ask = (url, init) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: service.PORT, path: url, agent: false, ...init }, res => {
    const body = [];
    res.on('data', chunk => body.push(chunk));
    res.on('error', reject);
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(body) }));
  });
  req.on('error', reject);
  req.end();
});
const askRange = (url, range) => ask(url, { headers: { range } });

(async () => {
  await new Promise(done => apple.listen(0, '127.0.0.1', done));
  service.onStart();
  service.onRequest();

  const ready = await ask('/ready?1');
  assert.strictEqual(ready.status, 200, 'the app must be able to tell the relay is up, however often it was started');
  assert.strictEqual(ready.headers['access-control-allow-origin'], '*', 'and read the answer from its own origin');

  // Tizen 5.0 reads a movie front to back, so an index at the end means
  // downloading hundreds of megabytes before the first frame.
  const video = await askRange(VIDEO, 'bytes=0-');
  assert.strictEqual(video.status, 206);
  assert.deepStrictEqual(video.body, PLAYABLE, 'the index must come first, pointing at where the samples now are');
  assert.strictEqual(video.headers['content-range'], 'bytes 0-' + (MOVIE.length - 1) + '/' + MOVIE.length);
  assert.strictEqual(video.headers['set-cookie'], undefined, 'only the headers a player needs may pass');

  const whole = await ask(VIDEO);
  assert.strictEqual(whole.status, 200);
  assert.deepStrictEqual(whole.body, PLAYABLE);
  assert.strictEqual(+whole.headers['content-length'], MOVIE.length);

  for (let from = 0; from < PLAYABLE.length; from += 7) {
    for (const to of [from, from + 30, '']) {
      const part = await askRange(VIDEO, 'bytes=' + from + '-' + to);
      assert.deepStrictEqual(part.body, PLAYABLE.subarray(from, to === '' ? undefined : to + 1), 'wrong bytes for ' + from + '-' + to);
    }
  }
  assert.strictEqual((await askRange(VIDEO, 'bytes=' + MOVIE.length + '-')).status, 416);

  asked.length = 0;
  await askRange(VIDEO, 'bytes=0-');
  assert.strictEqual(asked.length, 1, 'the index of a video being played must not be fetched again on every seek');

  for (const name of ['indexed.mov', 'odd.mov', 'tail.mov', 'huge.mov', 'lying.mov', 'short.mov']) {
    const part = await askRange(DIR + name, 'bytes=3-');
    assert.strictEqual(part.status, 206);
    assert.deepStrictEqual(part.body, FILES[name].subarray(3), name + ' must pass as Apple sent it');
  }

  assert.strictEqual(options.hostname, 'sylvan.apple.com');
  assert.notStrictEqual(options.rejectUnauthorized, false, 'the certificate must still be checked');
  assert.ok(options.ca.length > 0);
  assert.strictEqual(options.agent, false, 'newer Nodes share connections that give up after 5 seconds');
  options.ca.forEach(pem => {
    const cert = new X509Certificate(pem);
    assert.match(cert.subject, /O=Apple Inc\./, 'only Apple roots may be trusted');
    assert.ok(cert.ca && cert.verify(cert.publicKey), 'and each must be a self-signed root');
  });

  const catalog = fs.readFileSync(path.join(__dirname, '../js/catalog.js'), 'utf8').match(/http:\/\/[^"]+/g);
  for (const url of catalog) {
    assert.strictEqual((await ask(url.replace('http://sylvan.apple.com', ''))).status, 200, 'must relay ' + url);
  }

  const head = await ask(VIDEO, { method: 'HEAD' });
  assert.strictEqual(head.status, 200);
  assert.strictEqual(+head.headers['content-length'], MOVIE.length);

  asked.length = 0;
  for (const url of ['/', '/other.mov', DIR + '../../x.mov', DIR + 'a.html', VIDEO + '?x=1', '//evil.example' + VIDEO]) {
    assert.strictEqual((await ask(url)).status, 404, 'must refuse ' + url);
  }
  assert.strictEqual((await ask(VIDEO, { method: 'POST' })).status, 405);
  assert.strictEqual(asked.length, 0, 'a refused request must never reach Apple');

  upstreamDown = true;
  assert.strictEqual((await ask(DIR + 'down.mov')).status, 502, 'an unreachable CDN must fail the request, not hang it');
  upstreamDown = false;
  assert.strictEqual((await ask(DIR + 'silent.mov')).status, 502, 'nor may a CDN that never answers');
  assert.deepStrictEqual((await ask(DIR + 'down.mov')).body, PLAYABLE, 'and neither may be remembered as an odd file');
  assert.deepStrictEqual((await ask(DIR + 'paused.mov')).body, PLAYABLE, 'a paused video stops reading for as long as the viewer likes and must not be cut off');
  // Serving Apple's own layout now and the rearranged one to the next request
  // would hand the player two halves of different files.
  assert.deepStrictEqual((await ask(DIR + 'blip.mov')).body, PLAYABLE, 'an index that fails to arrive must be asked for again');
  assert.strictEqual((await ask(DIR + 'flaky.mov')).status, 502, 'and the request must fail if it never does');
  // Apple drops a prepared video after minutes of silence. Tizen 5.0 would then
  // reopen it from the first byte in the middle of playback, and freeze.
  assert.deepStrictEqual((await ask(DIR + 'cut.mov')).body, PLAYABLE, 'a stream Apple drops must go on where it stopped');
  const idle = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: service.PORT, path: DIR + 'idle.mov', agent: false }, res => {
      const body = [];
      res.on('error', reject);
      res.on('end', () => resolve(Buffer.concat(body)));
      setTimeout(() => res.on('data', chunk => body.push(chunk)), 900);
    }).on('error', reject);
  });
  assert.strictEqual(idle.length, LONG.length, 'however many times Apple drops it while the viewer waits');
  assert.ok(idle.subarray(-1000).equals(LONG.subarray(LONG.length - SHIFT - 1000, LONG.length - SHIFT)), 'and the bytes must still line up');
  await assert.rejects(ask(DIR + 'dead.mov'), 'but one that yields nothing must drop, so the player can retry');
  assert.strictEqual((await ask('/ready')).status, 200, 'and the relay must outlive it');

  const closed = new Promise(done => { upstreamClosed = done; });
  const viewer = http.get({ host: '127.0.0.1', port: service.PORT, path: DIR + 'endless.mov', agent: false }, res => {
    res.on('error', () => {});
    res.once('data', () => setTimeout(() => viewer.destroy(), 50));
  });
  viewer.on('error', () => {});
  await closed;

  service.onStop();
  await assert.rejects(ask('/ready'), 'a stopped service must release the port');
  apple.close();
  apple.closeAllConnections();
  console.log('service tests passed');
})().catch(error => { console.error(error); process.exit(1); });
