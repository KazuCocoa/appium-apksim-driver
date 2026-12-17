import assert from 'node:assert/strict';

const key = 'element-6066-11e4-a52e-4f735466cecf';

export async function compareXPath(cmd, row) {
  const find = async (value, using = 'xpath') => {
    const result = await cmd('/element', {using, value});
    assert(result[key]);
    return '/element/' + result[key];
  };
  const cases = [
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
    assert.equal(await cmd(path + '/text'), 'Row 3');
    const start = performance.now();
    for (let i = 0; i < count; i++) await locate();
    row[name] = +((performance.now() - start) / count).toFixed(3);
  }
}
