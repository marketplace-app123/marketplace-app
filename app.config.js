module.exports = ({ config }) => {
  if (process.env.APP_VARIANT !== 'preview') return config;
  return {
    ...config,
    name: 'Eventi e Fiere Market Beta',
    scheme: 'eventiefieremarketbeta',
    android: { ...config.android, package: 'com.eventiefiere.market.beta' },
    ios: { ...config.ios, bundleIdentifier: 'com.eventiefiere.market.beta' },
  };
};
