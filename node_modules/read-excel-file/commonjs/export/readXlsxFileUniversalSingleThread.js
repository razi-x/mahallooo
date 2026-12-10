"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports["default"] = readXlsxFile;
var _parseXml = _interopRequireDefault(require("../xml/parseXml.js"));
var _unpackXlsxFileUniversalSingleThread = _interopRequireDefault(require("./unpackXlsxFileUniversalSingleThread.js"));
var _parseSpreadsheetContents = _interopRequireDefault(require("../xlsx/parseSpreadsheetContents.js"));
function _interopRequireDefault(obj) { return obj && obj.__esModule ? obj : { "default": obj }; }
var createWorkerFunction = undefined;

/**
 * Reads an `.xlsx` file.
 * @param  {(Blob|ArrayBuffer|ArrayBufferView)} input
 * @param  {object} [options]
 * @return {Promise<Sheet[]>}
 */
function readXlsxFile(input, options) {
  // `options.worker` is ignored in this case because this export is single-threaded by design.
  return (0, _unpackXlsxFileUniversalSingleThread["default"])(input).then(function (contents) {
    return (0, _parseSpreadsheetContents["default"])(createWorkerFunction, _parseXml["default"], contents, options);
  });
}
//# sourceMappingURL=readXlsxFileUniversalSingleThread.js.map