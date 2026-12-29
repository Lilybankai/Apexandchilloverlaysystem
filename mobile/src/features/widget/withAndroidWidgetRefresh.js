/**
 * expo-widgets tells Android never to redraw a widget by itself. This asks for every 30 minutes, Android's
 * shortest, so a race that has started makes way for the next one. List it BEFORE expo-widgets in app.json:
 * the plugin listed first writes last.
 */
const { withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

module.exports = (config) => withDangerousMod(config, ['android', (c) => {
  const dir = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res/xml');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.xml')) : [];
  let done = 0;
  for (const f of files) {
    const file = path.join(dir, f), xml = fs.readFileSync(file, 'utf8');
    if (!/<appwidget-provider[\s\S]*android:updatePeriodMillis="\d+"/.test(xml)) continue;
    fs.writeFileSync(file, xml.replace(/android:updatePeriodMillis="\d+"/, 'android:updatePeriodMillis="1800000"'));
    done += 1;
  }
  if (!done) throw new Error('withAndroidWidgetRefresh found no widget: list it before expo-widgets in app.json.');
  return c;
}]);
