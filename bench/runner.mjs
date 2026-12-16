import api from 'appium/driver.js';
const {BaseDriver, JWProxy} = api;
// Only translate the Appium routes used by this experiment. The on-device
// UiAutomator2 Server performs all lookups, gestures and screenshots.
export class RunnerDriver extends BaseDriver {
  locatorStrategies = ['id', 'class name', 'accessibility id', 'xpath'];
  proxy = new JWProxy({server: '127.0.0.1', port: 6790, base: '', timeout: 15000});

  async createSession(...args) {
    const session = await super.createSession(...args);
    try {
      await this.proxy.command('/session', 'POST', {
        capabilities: {
          firstMatch: [{}],
          alwaysMatch: {
            platformName: 'Android',
            automationName: 'UiAutomator2',
          },
        },
      });
      return session;
    } catch (err) {
      await super.deleteSession(session[0]);
      throw err;
    }
  }

  async deleteSession(id) {
    try {
      await this.proxy.command('/session/' + this.proxy.sessionId, 'DELETE');
    } finally {
      await super.deleteSession(id);
    }
  }

  findElOrEls(strategy, selector, multiple) {
    return this.proxy.command(multiple ? '/elements' : '/element', 'POST', {strategy, selector, multiple, context: ''});
  }

  updateSettings(settings) {
    return this.proxy.command('/appium/settings', 'POST', {settings});
  }
  getSettings() {
    return this.proxy.command('/appium/settings', 'GET');
  }
  setValue(text, elementId) {
    return this.proxy.command('/element/' + elementId + '/value', 'POST', {text, elementId, replace: false});
  }
  clear(id) {
    return this.proxy.command('/element/' + id + '/clear', 'POST', {elementId: id});
  }
  performActions(actions) {
    return this.proxy.command('/actions', 'POST', {actions});
  }
  getPageSource() {
    return this.proxy.command('/source', 'GET');
  }
  getScreenshot() {
    return this.proxy.command('/screenshot', 'GET');
  }
  getText(id) {
    return this.proxy.command('/element/' + encodeURIComponent(id) + '/text', 'GET');
  }
  click(id) {
    return this.proxy.command('/element/' + encodeURIComponent(id) + '/click', 'POST', {element: id});
  }
}
