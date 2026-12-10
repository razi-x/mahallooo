"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports["default"] = readXlsxFile;
var _browser = _interopRequireDefault(require("worker-f/browser"));
var _parseXml = _interopRequireDefault(require("../xml/parseXml.js"));
var _unpackXlsxFileUniversal = _interopRequireDefault(require("./unpackXlsxFileUniversal.js"));
var _parseSpreadsheetContents = _interopRequireDefault(require("../xlsx/parseSpreadsheetContents.js"));
function _interopRequireDefault(obj) { return obj && obj.__esModule ? obj : { "default": obj }; }
/**
 * Reads an `.xlsx` file.
 * @param  {(File|Blob|ArrayBuffer|ArrayBufferView)} input
 * @param  {object} [options]
 * @return {Promise<Sheet[]>}
 */
function readXlsxFile(input, options) {
  return (0, _unpackXlsxFileUniversal["default"])(input, options && options.worker).then(function (contents) {
    return (0, _parseSpreadsheetContents["default"])(_browser["default"], _parseXml["default"], contents, options);
  });
}
//# sourceMappingURL=readXlsxFileBrowser.js.map