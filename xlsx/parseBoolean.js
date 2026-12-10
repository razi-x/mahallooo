"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports["default"] = parseBoolean;
var _InvalidSpreadsheetError = _interopRequireDefault(require("./InvalidSpreadsheetError.js"));
function _interopRequireDefault(obj) { return obj && obj.__esModule ? obj : { "default": obj }; }
// `xs:boolean` "boolean" type in the XLSX specification supports
// both "1" and "true" as `TRUE` and both "0" and "false" as `FALSE`.
// https://github.com/catamphetamine/read-excel-file/pull/127/
function parseBoolean(string) {
  if (string === '1' || string === 'true') {
    return true;
  }
  if (string === '0' || string === 'false') {
    return false;
  }
  throw new _InvalidSpreadsheetError["default"]("Not a boolean: ".concat(string));
}
//# sourceMappingURL=parseBoolean.js.map