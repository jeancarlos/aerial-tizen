// SPDX-FileCopyrightText: 2026 Jean
// SPDX-License-Identifier: MIT
//
// Finds and starts service/relay.js, which fetches Apple's videos for the
// player. A TV that cannot run it keeps the direct URLs.
var RELAY_URL = 'http://127.0.0.1:18643';
var RELAY_SERVICE = 'AerialScr0.AerialRelay';
var RELAY_POLL_MS = 300;
var RELAY_RELAUNCH_MS = 3000;
var RELAY_GIVE_UP_MS = 12000;

var relayUp = false;
var relayUnavailable = false;
var relayWaiter = null;

function relayUrl(url) {
  var apple = 'http://sylvan.apple.com/';
  return relayUp && url.indexOf(apple) === 0 ? RELAY_URL + '/' + url.slice(apple.length) : '';
}

// Newer TVs only start a service through wrt:service (index.html), older ones
// only through launchAppControl. Neither reports reliably, so the probe decides.
function relayLaunch(attempt) {
  try {
    if (typeof WrtService !== 'undefined' && attempt % 2 === 0) {
      Promise.resolve(new WrtService(RELAY_SERVICE).start()).catch(function () {});
      return;
    }
    tizen.application.launchAppControl(
      new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/service'),
      RELAY_SERVICE, function () {}, function () {});
  } catch (e) {}
}

function relayProbe(done) {
  var xhr = new XMLHttpRequest();
  xhr.onloadend = function () { done(xhr.status === 200); };
  try {
    xhr.open('GET', RELAY_URL + '/ready?' + Date.now(), true);
    xhr.timeout = 1000;
    xhr.send();
  } catch (e) { done(false); }
}

// Calls back once the relay answers, or once it is clear that it will not.
// Asked before every video, because the TV may kill the service at any time.
function relayEnsure(done) {
  if (relayUnavailable || typeof tizen.application.launchAppControl !== 'function') { done(); return; }
  var waiting = relayWaiter !== null;
  relayWaiter = done;
  if (waiting) return;

  var startedAt = Date.now();
  var launches = 0;
  function finish() {
    var waiter = relayWaiter;
    relayWaiter = null;
    waiter();
  }
  function check() {
    relayProbe(function (up) {
      var waited = Date.now() - startedAt;
      relayUp = up;
      if (up) {
        if (launches) telemetry('relay_started', { ms: waited });
        finish();
        return;
      }
      if (waited >= RELAY_GIVE_UP_MS) {
        relayUnavailable = true;
        telemetry('relay_unavailable', { ms: waited });
        finish();
        return;
      }
      if (waited >= launches * RELAY_RELAUNCH_MS) relayLaunch(launches++);
      setTimeout(check, RELAY_POLL_MS);
    });
  }
  check();
}
