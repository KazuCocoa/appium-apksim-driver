export const NATIVE_CONTEXT = 'NATIVE_APP';
export const WEBVIEW_PREFIX = 'WEBVIEW_';
export const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';
export const MAX_ELEMENT_REFERENCES = 1000;
export const MAX_ACTION_DURATION_MS = 5000;
export const MAX_WINDOW_DIMENSION = 4096;
export const LOGCAT_LINES = 500;
export const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

export const SOCKET_TIMEOUT_MS = 10000;
export const WEBVIEW_HANDSHAKE_TIMEOUT_MS = 3000;
export const CLI_TIMEOUT_MS = 30000;
export const LAUNCH_TIMEOUT_MS = 45000;
export const LAUNCH_COMMAND_TIMEOUT_MS = 1500;
export const DEFAULT_APP_WAIT_MS = 20000;
export const EDITOR_FOCUS_TIMEOUT_MS = 4000;
export const POLL_INTERVAL_MS = 100;

export const CAPABILITY_CONSTRAINTS = {
  apksimInstance: {presence: true, isString: true},
  appPackage: {isString: true},
  appActivity: {isString: true},
  appWaitPackage: {isString: true},
  appWaitActivity: {isString: true},
  appWaitDuration: {isNumber: true},
  autoLaunch: {isBoolean: true},
  apksimProfile: {isString: true},
  apksimNightMode: {isBoolean: true},
  apksimSensorPose: {isString: true},
  apksimWebViewRunner: {isBoolean: true},
  apksimWebView: {isBoolean: true},
} as const;

export const EXECUTE_METHOD_MAP = {
  'mobile: getCurrentActivity': {command: 'getCurrentActivity'},
  'mobile: getCurrentPackage': {command: 'getCurrentPackage'},
} as const;

export const NEW_METHOD_MAP = {
  '/session/:sessionId/appium/device/current_package': {GET: {command: 'getCurrentPackage'}},
  '/session/:sessionId/appium/device/current_activity': {GET: {command: 'getCurrentActivity'}},
};

export const SENSOR_POSES = [
  'portrait',
  'reverse-portrait',
  'landscape',
  'reverse-landscape',
  'flat',
  'face-down',
];

export const DEVICE_PROFILES = ['phone', 'phone-small', 'foldable', 'tablet', 'tv', 'wear', 'auto'];

export const NATIVE_STRATEGIES = ['id', 'class name', 'accessibility id', 'xpath'];

export const SPECIAL_KEYS = new Map([
  ['\uE003', 'DEL'],
  ['\uE004', 'TAB'],
  ['\uE006', 'ENTER'],
  ['\uE007', 'ENTER'],
  ['\uE00C', 'ESCAPE'],
  ['\uE00D', 'SPACE'],
  ['\uE012', 'DPAD_LEFT'],
  ['\uE013', 'DPAD_UP'],
  ['\uE014', 'DPAD_RIGHT'],
  ['\uE015', 'DPAD_DOWN'],
  ['\uE017', 'FORWARD_DEL'],
]);

export const CLASS_NAMES = new Map([
  ['com.android.internal.policy.DecorView', 'android.widget.FrameLayout'],
  ['androidx.compose.ui.platform.AndroidComposeView', 'android.view.View'],
]);
export const ATTRIBUTE_ALIASES = new Map([
  ['name', 'text'],
  ['classname', 'class'],
  ['contentdescription', 'content-desc'],
  ['resourceid', 'resource-id'],
  ['longclickable', 'long-clickable'],
  ['importantforaccessibility', 'important-for-accessibility'],
  ['a11y-important', 'important-for-accessibility'],
  ['screenreaderfocusable', 'screen-reader-focusable'],
]);

// XML 1.0 excludes some controls and unpaired surrogates. The Unicode flag
// keeps supplementary characters intact. Raw WebDriver attributes stay unchanged.
export const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u;
export const INVALID_XML_CHARS = new RegExp(INVALID_XML.source, 'gu');
export const XML_ESCAPES = new RegExp(INVALID_XML.source + '|[&<>"\\n\\r\\t]', 'gu');

export const XML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\n': '&#10;',
  '\r': '&#13;',
  '\t': '&#9;',
};

// Only inspect function calls on a repeat lookup. XPath can depend on time
// or call extension functions even if the UI has not changed.
export const STABLE_XPATH_FUNCTIONS = new Set([
  'contains',
  'starts-with',
  'ends-with',
  'matches',
  'lower-case',
  'upper-case',
  'normalize-space',
  'position',
  'last',
  'not',
  'count',
  'string',
]);
