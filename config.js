// Public settings for the page. Nothing here is secret: the API checks every request itself.
// Two environments, chosen by the page address (no build step):
//   https://biaxin-94.github.io/kawo-web/       -> prod (the family's app, opened from the prod LINE OA)
//   https://biaxin-94.github.io/kawo-web/dev/   -> dev  (the dev branch, opened from the dev LINE OA)
// LIFF_ID: LIFF app ID (LINE Login channel > LIFF tab). API_URL: that environment's Apps Script /exec URL,
// WITHOUT the ?k= webhook key.
(function () {
  var ENVS = {
    prod: {
      LIFF_ID: '2012605935-Ff8pkqrQ',
      // the new server (kawo-backend server/); it passes homes that haven't moved on to the old bot.
      // Way back (raise config.js?v= in index.html too): 'https://script.google.com/macros/s/AKfycbxWC0IDkCCdmTVcnJS0j_iBl9_Cu0kNstFWJ0IHe0S-_8ich4Cpi_xdJoxjp7XV7g1U/exec'
      API_URL: 'https://kawo-bot-417874277611.asia-southeast1.run.app/api',
    },
    dev: {
      LIFF_ID: '2012731478-47a0VJxY',
      // the new server (kawo-backend server/); it passes homes that haven't moved on to the old bot.
      // Way back: 'https://script.google.com/macros/s/AKfycbzd-tEZGvRzrEAZo3Mf69OMjeGwv6Jk0qAvC1om-l9W9joEZ0qnULuhLqxA8V9KsTMy/exec'
      API_URL: 'https://kawo-bot-212417779906.asia-southeast1.run.app/api',
    },
  };
  var env = /\/dev\//.test(location.pathname) ? 'dev' : 'prod';
  window.KAWO_CONFIG = Object.assign({ ENV: env }, ENVS[env]);
})();
