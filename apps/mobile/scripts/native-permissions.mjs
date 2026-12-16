// Adds the permissions the dashboard needs to the generated native projects.
//
// The ios/ and android/ folders are produced by `cap add` and are not in the
// repo, so permissions can't simply be committed into them. This runs after
// `cap add` and after every `cap sync` (see package.json) and is idempotent:
// it only inserts what's missing and never touches anything else.
//
// Camera: the register (POS) identifies products from a photo. In the web view
// that's getUserMedia (live viewfinder) or <input capture> (photo fallback);
// iOS kills the app outright on camera access without NSCameraUsageDescription,
// and Android's WebView can only be granted the camera if the manifest declares it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const IOS_KEYS = {
  NSCameraUsageDescription: 'WABOS usa la cámara para identificar productos en el punto de venta.',
  NSPhotoLibraryUsageDescription: 'WABOS usa tus fotos para identificar productos y subir imágenes del catálogo.',
};
const ANDROID_PERMISSIONS = ['android.permission.CAMERA'];

const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function patchInfoPlist(xml) {
  let out = xml;
  const added = [];
  for (const [key, text] of Object.entries(IOS_KEYS)) {
    if (out.includes(`<key>${key}</key>`)) continue;
    // The root dict closes right before </plist>.
    const at = out.lastIndexOf('</dict>');
    if (at < 0) throw new Error('Info.plist: no root </dict>');
    out = `${out.slice(0, at)}\t<key>${key}</key>\n\t<string>${escapeXml(text)}</string>\n${out.slice(at)}`;
    added.push(key);
  }
  return { xml: out, added };
}

export function patchManifest(xml) {
  let out = xml;
  const added = [];
  for (const perm of ANDROID_PERMISSIONS) {
    if (out.includes(`android:name="${perm}"`)) continue;
    const at = out.indexOf('<application');
    if (at < 0) throw new Error('AndroidManifest.xml: no <application>');
    out = `${out.slice(0, at)}<uses-permission android:name="${perm}" />\n    ${out.slice(at)}`;
    added.push(perm);
  }
  return { xml: out, added };
}

function apply(file, patch) {
  if (!fs.existsSync(file)) return `skip  ${path.relative(root, file)} (platform not added yet)`;
  const { xml, added } = patch(fs.readFileSync(file, 'utf8'));
  if (added.length) fs.writeFileSync(file, xml);
  return `${added.length ? 'added' : 'ok   '} ${path.relative(root, file)}${added.length ? `: ${added.join(', ')}` : ''}`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  console.log(apply(path.join(root, 'ios/App/App/Info.plist'), patchInfoPlist));
  console.log(apply(path.join(root, 'android/app/src/main/AndroidManifest.xml'), patchManifest));
}
