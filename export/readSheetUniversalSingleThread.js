"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports["default"] = readSheet;
var _parseXml = _interopRequireDefault(require("../xml/parseXml.js"));
var _unpackXlsxFileUniversalSingleThread = _interopRequireDefault(require("./unpackXlsxFileUniversalSingleThread.js"));
var _parseSheet = _interopRequireDefault(require("./parseSheet.js"));
function _interopRequireDefault(obj) { return obj && obj.__esModule ? obj : { "default": obj }; }
var createWorkerFunction = undefined;

/**
 * Reads a single sheet from an `.xlsx` file.
 * @param  {(Blob|ArrayBuffer|ArrayBufferView)} input
 * @param  {(number|string)} [sheet] — Sheet number or sheet name
 * @param  {object} [options]
 * @return {Promise<SheetData>}
 */
function readSheet(input, sheet, options) {
  // `sheet` argument is optional.
  // It could be omitted while `options` argument is passed.
  if (!options && sheet && typeof sheet !== 'number' && typeof sheet !== 'string') {
    options = sheet;
    sheet = undefined;
  }
  return (0, _unpackXlsxFileUniversalSingleThread["default"])(input).then(function (contents) {
    return (0, _parseSheet["default"])(createWorkerFunction, _parseXml["default"], contents, sheet, options);
  });
}
//# sourceMappingURL=readSheetUniversalSingleThread.js.map