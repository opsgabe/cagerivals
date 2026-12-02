// The connection helpers browsers need to play across the internet: Google's public STUN server, plus a TURN relay for
// strict networks when TURN_URL, TURN_USERNAME and TURN_CREDENTIAL are set in the host's environment settings.
//   GET /api/ice  ->  { iceServers: [...] }
// The TURN key never appears in the repository; a TURN relay is optional and costs delay only for the pairs that need it.
'use strict';

function iceServers(env = process.env) {
  const servers = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (env.TURN_URL && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    servers.push({ urls: env.TURN_URL.split(',').map(u => u.trim()).filter(Boolean), username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
  }
  return servers;
}

module.exports = (req, res) => {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ iceServers: iceServers() }));
};
module.exports.iceServers = iceServers;
