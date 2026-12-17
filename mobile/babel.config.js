module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // SDK 54: babel-preset-expo ya agrega el plugin de worklets/reanimated.
  };
};
