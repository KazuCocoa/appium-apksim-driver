import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

import {DOMParser} from '@xmldom/xmldom';

import {ELEMENT_KEY as key} from '../../lib/constants.ts';

export async function compareXPath(cmd, row) {
  const find = async (value, using = 'xpath') => {
    const result = await cmd('/element', {using, value});
    assert(result[key]);
    return '/element/' + result[key];
  };
  const files = process.env.APKSIM_BENCH === 'files';
  if (files) {
    const xml = await cmd('/source');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const views = Array.from(doc.documentElement.getElementsByTagName('*'));
    const itemId = 'org.fossify.filemanager:id/item_name';
    const names = views
      .filter((v) => v.getAttribute('resource-id') === itemId)
      .map((v) => v.getAttribute('text'));
    row.nodes = views.length;
    row.bounds = views[0].getAttribute('bounds');
    row.namesHash = createHash('sha256').update(JSON.stringify(names)).digest('hex');
    row.items = (
      await cmd('/elements', {
        using: 'xpath',
        value: '//*[@resource-id="' + itemId + '"]',
      })
    ).length;
    assert.equal(row.items, names.length);
  }
  const cases = files
    ? [
        ['exact', '//*[@text="TestFolder002"]'],
        ['compound', '//*[@resource-id="org.fossify.filemanager:id/item_name" and @text="TestFolder002"]'],
        ['contains', '//*[contains(@text,"TestFolder002")]'],
        ['matches', '//*[matches(@text,"^TestFolder002$")]'],
        [
          'position',
          '(//*[@resource-id="org.fossify.filemanager:id/item_name" and starts-with(@text,"TestFolder")])[2]',
        ],
      ]
    : [
        ['id', 'row3', 'id'],
        ['exact', '//*[@resource-id="row3"]'],
        ['compound', '//android.widget.TextView[@resource-id="row3" and @enabled="true"]'],
        ['contains', '//android.widget.TextView[contains(@text,"Row 3")]'],
        ['matches', '//android.widget.TextView[matches(@text,"^Row 3$")]'],
      ];
  const count = 20;
  for (let i = 0; i < row.index % cases.length; i++) cases.push(cases.shift());
  for (const [name, selector, using] of cases) {
    const locate = () => find(selector, using);
    const path = await locate();
    assert.equal(await cmd(path + '/text'), files ? 'TestFolder002' : 'Row 3');
    const start = performance.now();
    for (let i = 0; i < count; i++) await locate();
    row[name] = +((performance.now() - start) / count).toFixed(3);
  }
}
