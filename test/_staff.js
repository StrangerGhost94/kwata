// The local test admin's authenticator code (its key is public and only exists on a development
// computer: see seedAdmin in server.js). Staff sign-in needs it with the password.
const staff = require('../src/staff');
module.exports = { code: () => staff.totp(staff.DEV_TOTP_SECRET) };
