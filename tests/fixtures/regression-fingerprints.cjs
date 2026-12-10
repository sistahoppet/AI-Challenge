const { createHash } = require('node:crypto');

// Fingerprints capture the reference outputs without storing a second copy of study results.
function fingerprint(value, normalize = (_key, field) => field) {
  const json = JSON.stringify(value, (key, field) => {
    if (field && typeof field === 'object' && !Array.isArray(field))
      return Object.fromEntries(
        Object.keys(field)
          .sort()
          .map((name) => [name, field[name]])
      );
    return normalize(key, field);
  });
  return createHash('sha256').update(json).digest('hex');
}

// Math can differ slightly across browser engines. The model tests cover exact areas.
function browserFingerprint(value) {
  return fingerprint(value, (key, field) => {
    if (typeof field !== 'number') return field;
    if (key === 'area') return undefined;
    return Math.round(field * 1e6) / 1e6;
  });
}

const modelBaseline = {
  demo: '03b8335e04bced3b9de38940686e6e862ba947afa6cbb514c66472566f7b4934',
  vesdre: 'be011fa305c0b5debe4b95e407d6c0fbdcdbeadd7922a798b38bf7652587be97',
  ahr: 'f0dc2baea1776fed594ac945b092da28c4ad9cce1439d246baeae1eb084b854c'
};
const browserBaseline = {
  vesdre: {
    score: '00182d6b55bb4e3fee778ddbad6f8db3f742fcc43de4ae6670610b1e53e35a63',
    results: '071413246ac7eb65da9485dfcd8628f9841dfb63dde0bdc393b7fcafffe44e91'
  },
  ahr: {
    score: 'b9797801edb0e94eff6287c281bd274c3b1c7975d53d421e655685371d8f9e4b',
    results: 'd0463a798a02e93cd5fc4020df1aa9d69f7f4578f506c21c2cfda3c45627ff3e',
    agreement: 'db1b71f91996d659b62a5375598940055251e114e18e7acf41a3ad4735e805a6'
  }
};

module.exports = { fingerprint, browserFingerprint, modelBaseline, browserBaseline };
