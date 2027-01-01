'use strict';

// Build numbers order signed updates, rollbacks and host components. Only
// productVersion is intended as the public version of the UI and installers.
const build = 116;
const productVersion = '1.4.2';
const productPattern = /^(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})\.(?:0|[1-9]\d{0,3})$/;
function validProduct(value) {
  return typeof value === 'string' && productPattern.test(value);
}
function display(version, product) {
  if (validProduct(product)) return 'V' + product.replace(/\.0$/, '');
  if (version === build) return 'V' + productVersion.replace(/\.0$/, '');
  if (version === 115) return 'V1.4.1';
  if (version === 114) return 'V1.4';
  if (version === 113) return 'V1.3.1';
  if (version === 112) return 'V1.3';
  if (version === 111) return 'V1.2';
  if (version === 110) return 'V1.1';
  return 'v' + version;
}
function releaseTag(name) {
  if (typeof name !== 'string') return null;
  if (name.startsWith('v') && validProduct(name.slice(1))) return {product:name.slice(1)};
  const match = /^notchshare-v([1-9]\d*)$/.exec(name);
  return match && Number.isSafeInteger(Number(match[1])) ? {build:Number(match[1])} : null;
}
function matches(tag, manifest) {
  if (!tag || (manifest.product_version !== undefined && !validProduct(manifest.product_version))) return false;
  return tag.build !== undefined ? tag.build === manifest.version :
    !!tag.product && tag.product === manifest.product_version;
}
module.exports = {build,productVersion,display,validProduct,releaseTag,matches};
