// SPDX-FileCopyrightText: 2026 Jean
// SPDX-License-Identifier: MIT
//
// Apple redirects every aerial to https and signs that host with its own CA,
// which TVs do not trust, so AVPlay refuses the stream. This service runs next
// to the app, checks Apple's certificate against Apple's public roots, and
// hands the video to the player over loopback.
//
// Tizen 5.0 runs this on Node 4: ES5 only.
var http = require('http');
var https = require('https');

var PORT = 18643;
var HOST = 'sylvan.apple.com';
var VIDEO_PATH = /^(\/Aerials\/2x)?\/Videos\/[\w.-]+\.(mov|mp4)$/;
var PASSED = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];
var ANSWER_TIMEOUT_MS = 15000;
var HEAD_BYTES = 64;
var MAX_INDEX_BYTES = 4 * 1024 * 1024;
var MOVIES_KEPT = 4;

// https://www.apple.com/certificateauthority/ - Apple Root CA, G2 and G3
var APPLE_ROOTS = [
  '-----BEGIN CERTIFICATE-----\n' +
  'MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwS\n' +
  'QXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9u\n' +
  'IEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcN\n' +
  'MTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBS\n' +
  'b290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9y\n' +
  'aXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49\n' +
  'AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtf\n' +
  'TjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517\n' +
  'IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr\n' +
  'MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gA\n' +
  'MGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4\n' +
  'at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM\n' +
  '6BgD56KyKA==\n' +
  '-----END CERTIFICATE-----',
  '-----BEGIN CERTIFICATE-----\n' +
  'MIIEuzCCA6OgAwIBAgIBAjANBgkqhkiG9w0BAQUFADBiMQswCQYDVQQGEwJVUzET\n' +
  'MBEGA1UEChMKQXBwbGUgSW5jLjEmMCQGA1UECxMdQXBwbGUgQ2VydGlmaWNhdGlv\n' +
  'biBBdXRob3JpdHkxFjAUBgNVBAMTDUFwcGxlIFJvb3QgQ0EwHhcNMDYwNDI1MjE0\n' +
  'MDM2WhcNMzUwMjA5MjE0MDM2WjBiMQswCQYDVQQGEwJVUzETMBEGA1UEChMKQXBw\n' +
  'bGUgSW5jLjEmMCQGA1UECxMdQXBwbGUgQ2VydGlmaWNhdGlvbiBBdXRob3JpdHkx\n' +
  'FjAUBgNVBAMTDUFwcGxlIFJvb3QgQ0EwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAw\n' +
  'ggEKAoIBAQDkkakJH5HbHkdQ6wXtXnmELes2oldMVeyLGYne+Uts9QerIjAC6Bg+\n' +
  '+FAJ039BqJj50cpmnCRrEdCju+QbKsMflZ56DKRHi1vUFjczy8QPTc4UadHJGXL1\n' +
  'XQ7Vf1+b8iUDulWPTV0N8WQ1IxVLFVkds5T39pyez1C6wVhQZ48ItCD3y6wsIG9w\n' +
  'tj8BMIy3Q88PnT3zK0koGsj+zrW5DtleHNbLPbU6rfQPDgCSC7EhFi501TwN22IW\n' +
  'q6NxkkdTVcGvL0Gz+PvjcM3mo0xFfh9Ma1CWQYnEdGILEINBhzOKgbEwWOxaBDKM\n' +
  'aLOPHd5lc/9nXmW8Sdh2nzMUZaF3lMktAgMBAAGjggF6MIIBdjAOBgNVHQ8BAf8E\n' +
  'BAMCAQYwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4EFgQUK9BpR5R2Cf70a40uQKb3\n' +
  'R01/CF4wHwYDVR0jBBgwFoAUK9BpR5R2Cf70a40uQKb3R01/CF4wggERBgNVHSAE\n' +
  'ggEIMIIBBDCCAQAGCSqGSIb3Y2QFATCB8jAqBggrBgEFBQcCARYeaHR0cHM6Ly93\n' +
  'd3cuYXBwbGUuY29tL2FwcGxlY2EvMIHDBggrBgEFBQcCAjCBthqBs1JlbGlhbmNl\n' +
  'IG9uIHRoaXMgY2VydGlmaWNhdGUgYnkgYW55IHBhcnR5IGFzc3VtZXMgYWNjZXB0\n' +
  'YW5jZSBvZiB0aGUgdGhlbiBhcHBsaWNhYmxlIHN0YW5kYXJkIHRlcm1zIGFuZCBj\n' +
  'b25kaXRpb25zIG9mIHVzZSwgY2VydGlmaWNhdGUgcG9saWN5IGFuZCBjZXJ0aWZp\n' +
  'Y2F0aW9uIHByYWN0aWNlIHN0YXRlbWVudHMuMA0GCSqGSIb3DQEBBQUAA4IBAQBc\n' +
  'NplMLXi37Yyb3PN3m/J20ncwT8EfhYOFG5k9RzfyqZtAjizUsZAS2L70c5vu0mQP\n' +
  'y3lPNNiiPvl4/2vIB+x9OYOLUyDTOMSxv5pPCmv/K/xZpwUJfBdAVhEedNO3iyM7\n' +
  'R6PVbyTi69G3cN8PReEnyvFteO3ntRcXqNx+IjXKJdXZD9Zr1KIkIxH3oayPc4Fg\n' +
  'xhtbCS+SsvhESPBgOJ4V9T0mZyCKM2r3DYLP3uujL/lTaltkwGMzd/c6ByxW69oP\n' +
  'IQ7aunMZT7XZNn/Bh1XZp5m5MkL72NVxnn6hUrcbvZNCJBIqxw8dtk2cXmPIS4AX\n' +
  'UKqK1drk/NAJBzewdXUh\n' +
  '-----END CERTIFICATE-----',
  '-----BEGIN CERTIFICATE-----\n' +
  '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\n' +
  '-----END CERTIFICATE-----'
];

var server = null;
var movies = [];

function refuse(res, status) {
  res.writeHead(status);
  res.end();
}

function ask(path, method, range, onAnswer, onError) {
  var headers = { 'accept-encoding': 'identity' };
  if (range) headers.range = range;
  var upstream = https.request({
    hostname: HOST, path: path, method: method, headers: headers, ca: APPLE_ROOTS,
    // The shared agent of newer Nodes gives a connection up after 5 seconds.
    agent: false
  }, function (answer) {
    // Only the answer is timed. Once it streams, silence is a paused video, and
    // a real stall is for the player's watchdog to catch.
    upstream.setTimeout(0);
    onAnswer(answer);
  });
  upstream.setTimeout(ANSWER_TIMEOUT_MS, function () { upstream.abort(); });
  upstream.on('error', onError);
  upstream.end();
  return upstream;
}

// ── Index first ──
//
// Apple's movies end with their index (moov). Tizen 5.0 reads a stream front to
// back, so it would download the whole file before the first frame. The relay
// presents the same movie with the index moved up, right behind ftyp, and the
// chunk offsets inside it shifted by the index's own length. The movie keeps
// its size, and everything after the index is streamed from Apple untouched.

function atomAt(buffer, at, end) {
  if (at + 8 > end) return null;
  var size = buffer.readUInt32BE(at);
  var header = 8;
  if (size === 1 && at + 16 <= end) {
    size = buffer.readUInt32BE(at + 8) * 4294967296 + buffer.readUInt32BE(at + 12);
    header = 16;
  }
  if (size < header) return null;
  return { type: buffer.toString('ascii', at + 4, at + 8), body: at + header, end: at + size };
}

function shiftOffsets(buffer, atom, shift) {
  if (atom.body + 8 > atom.end) return false;
  var wide = atom.type === 'co64';
  var count = buffer.readUInt32BE(atom.body + 4);
  var at = atom.body + 8;
  if (at + count * (wide ? 8 : 4) > atom.end) return false;
  for (; count > 0; count--, at += wide ? 8 : 4) {
    var low = buffer.readUInt32BE(wide ? at + 4 : at) + shift;
    if (low > 4294967295) {
      if (!wide) return false;
      buffer.writeUInt32BE(buffer.readUInt32BE(at) + 1, at);
      low -= 4294967296;
    }
    buffer.writeUInt32BE(low, wide ? at + 4 : at);
  }
  return true;
}

function shiftIndex(buffer, at, end, shift) {
  while (at < end) {
    var atom = atomAt(buffer, at, end);
    if (!atom || atom.end > end) return false;
    if (/^(moov|trak|mdia|minf|stbl)$/.test(atom.type)) {
      if (!shiftIndex(buffer, atom.body, atom.end, shift)) return false;
    } else if (/^(stco|co64)$/.test(atom.type)) {
      if (!shiftOffsets(buffer, atom, shift)) return false;
    }
    at = atom.end;
  }
  return true;
}

// Calls back with false when Apple could not be read, null when it has no such range.
function read(path, from, to, callback) {
  // A dropped answer can be reported by the answer, the request or both.
  function done(data, total) {
    if (callback) callback(data, total);
    callback = null;
  }
  ask(path, 'GET', 'bytes=' + from + '-' + to, function (answer) {
    var chunks = [];
    var total = /\/(\d+)$/.exec(answer.headers['content-range'] || '');
    if (answer.statusCode !== 206 || !total) { answer.resume(); done(answer.statusCode < 500 && null); return; }
    answer.on('data', function (chunk) { chunks.push(chunk); });
    answer.on('end', function () {
      var data = Buffer.concat(chunks);
      var size = Number(total[1]);
      // Node 4 ends a dropped answer as if it were whole.
      done(data.length === Math.min(to + 1, size) - from && data, size);
    });
    answer.on('aborted', function () { done(false); });
    answer.on('error', function () {});
  }, function () { done(false); });
}

// Calls back with { front, moved, total }, null for a file to pass as it is, or
// false when Apple could not be read.
function readMovie(path, done) {
  read(path, 0, HEAD_BYTES - 1, function (head, total) {
    if (!head) { done(head); return; }
    var ftyp = atomAt(head, 0, head.length);
    if (!ftyp || ftyp.type !== 'ftyp') { done(null); return; }
    var atom = ftyp;
    while (atom && atom.type !== 'mdat' && atom.type !== 'moov') atom = atomAt(head, atom.end, head.length);
    if (!atom || atom.type === 'moov' || atom.end >= total || total - atom.end > MAX_INDEX_BYTES) { done(null); return; }
    read(path, atom.end, total - 1, function (index) {
      if (!index) { done(index); return; }
      var moov = atomAt(index, 0, index.length);
      var fits = moov && moov.type === 'moov' && moov.end === index.length &&
        shiftIndex(index, 0, index.length, index.length);
      done(fits ? { front: Buffer.concat([head.slice(0, ftyp.end), index]), moved: index.length, total: total } : null);
    });
  });
}

function movieAt(path, done) {
  for (var i = 0; i < movies.length; i++) {
    if (movies[i].path === path) { done(movies[i].movie); return; }
  }
  function keep(movie) {
    // The one playing and the one being prepared, with room for a skip.
    if (movie) movies = movies.concat({ path: path, movie: movie }).slice(-MOVIES_KEPT);
    done(movie);
  }
  readMovie(path, function (movie) {
    if (movie === false) readMovie(path, keep);
    else keep(movie);
  });
}

// ── Relay ──

function passThrough(req, res) {
  var upstream = ask(req.url, req.method, req.headers.range, function (answer) {
    var out = {};
    PASSED.forEach(function (name) {
      if (answer.headers[name]) out[name] = answer.headers[name];
    });
    answer.on('aborted', function () { req.socket.destroy(); });
    answer.on('error', function () {});
    res.writeHead(answer.statusCode, out);
    answer.pipe(res);
  }, function () {
    if (res.headersSent) req.socket.destroy();
    else refuse(res, 502);
  });
  res.on('close', function () { upstream.abort(); });
}

// Sends Apple's bytes from..to and ends the response. Apple drops a stream the
// player has not read for minutes, which is what a prepared video looks like,
// so a short answer is continued from where it stopped, once the player reads again.
function streamBytes(req, res, from, to) {
  var upstream = null;
  var gone = false;
  var full = false;
  var onDrain = null;
  function drop() { req.socket.destroy(); }
  function whenRead(action) {
    if (full) onDrain = action;
    else action();
  }
  res.on('drain', function () {
    var action = onDrain;
    full = false;
    onDrain = null;
    if (action && !gone) action();
  });
  function next() {
    var before = from;
    var settled = false;
    var answered = false;
    function settle() {
      if (settled || gone) return;
      settled = true;
      if (from > to) res.end();
      else if (from > before) whenRead(next);
      else drop();
    }
    upstream = ask(req.url, 'GET', 'bytes=' + from + '-' + to, function (answer) {
      answered = true;
      if (answer.statusCode !== 206) { drop(); return; }
      answer.on('data', function (chunk) {
        from += chunk.length;
        full = !res.write(chunk);
        if (full) answer.pause();
        whenRead(function () { answer.resume(); });
      });
      answer.on('error', function () {});
      // Node 4 ends a dropped answer, newer ones only close it.
      answer.on('end', settle);
      answer.on('close', settle);
    }, function () {
      // An answer that broke may still hold bytes to hand over; its end decides.
      if (!answered) settle();
    });
  }
  res.on('close', function () { gone = true; upstream.abort(); });
  next();
}

function sendMovie(req, res, movie) {
  var range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  var from = range ? Number(range[1]) : 0;
  var to = range && range[2] ? Math.min(Number(range[2]), movie.total - 1) : movie.total - 1;
  if (from > to) { refuse(res, 416); return; }
  var out = { 'content-type': 'video/quicktime', 'content-length': to - from + 1, 'accept-ranges': 'bytes' };
  if (range) out['content-range'] = 'bytes ' + from + '-' + to + '/' + movie.total;
  res.writeHead(range ? 206 : 200, out);
  if (from < movie.front.length) res.write(movie.front.slice(from, to + 1));
  if (to < movie.front.length) { res.end(); return; }
  var start = Math.max(from, movie.front.length) - movie.moved;
  streamBytes(req, res, start, to - movie.moved);
}

function relay(req, res) {
  if (req.method === 'HEAD') { passThrough(req, res); return; }
  var gone = false;
  res.on('close', function () { gone = true; });
  movieAt(req.url, function (movie) {
    if (gone) return;
    if (movie) sendMovie(req, res, movie);
    // Passing it as it is would change the layout between two requests.
    else if (movie === false) refuse(res, 502);
    else passThrough(req, res);
  });
}

function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(res, 405);
  if (req.url.split('?')[0] === '/ready') {
    res.writeHead(200, { 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    return res.end();
  }
  if (!VIDEO_PATH.test(req.url)) return refuse(res, 404);
  relay(req, res);
}

function start() {
  if (server) return;
  server = http.createServer(handle);
  // A prepared video waits, silent, for as long as the current one lasts.
  server.setTimeout(0);
  server.on('error', function () { server = null; });
  server.listen(PORT, '127.0.0.1');
}

function stop() {
  if (server) server.close();
  server = null;
}

module.exports = { PORT: PORT, onStart: start, onRequest: start, onStop: stop };
