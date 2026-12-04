const { test } = require('node:test');
const assert = require('node:assert/strict');
const withAndroidCleartextTraffic = require('../plugins/withAndroidCleartextTraffic');

async function cleartextIn(profile) {
  const previous = process.env.EAS_BUILD_PROFILE;
  if (profile === undefined) delete process.env.EAS_BUILD_PROFILE;
  else process.env.EAS_BUILD_PROFILE = profile;
  try {
    const config = withAndroidCleartextTraffic({ name: 'app', slug: 'app' });
    const application = { $: {} };
    await config.mods.android.manifest({
      ...config,
      modRequest: {},
      modResults: { manifest: { application: [application] } },
    });
    return application.$['android:usesCleartextTraffic'];
  } finally {
    if (previous === undefined) delete process.env.EAS_BUILD_PROFILE;
    else process.env.EAS_BUILD_PROFILE = previous;
  }
}

test('only the development profile allows plain HTTP', async () => {
  assert.equal(await cleartextIn('development'), 'true');
  assert.equal(await cleartextIn('preview'), 'false');
  assert.equal(await cleartextIn('production'), 'false');
  assert.equal(await cleartextIn(undefined), 'false');
});
