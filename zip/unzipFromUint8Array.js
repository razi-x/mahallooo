"use strict";

Object.defineProperty(exports, "__esModule", {
  value: true
});
exports["default"] = unzipFromUint8Array;
var _fflate = require("fflate");
var _UnzipError = require("./UnzipError.js");
// `fflate` uses "synchronous" decompressor on `.zip` files that're under `512KB`
// (or when the compression level is too low), and an "asynchronous" (web worker)
// decompressor otherwise, as it can be seen from the source code of the `unzip()` function.
// This is because using web workers comes with an overhead of
// both creating a new worker and sending data back and forth.
//

/**
 * Reads `*.zip` file contents. Ignores anything besides `.xml` or `.xml.rels` files.
 * @param  {Uint8Array} input
 * @param  {object} [options]
 * @return {Promise<Record<string,Uint8Array>>} Resolves to an object holding `*.zip` file entries.
 */
function unzipFromUint8Array(input, options) {
  return unzipPromise(input, options).then(function (result) {
    return result;
  }, handleError);
}
function unzipPromise(input, options) {
  return new Promise(function (resolve, reject) {
    // `unzip()` will resort to "synchronous" decompression in two edge cases:
    // * When the archive size is less than `512KB`.
    // * When the data is barely compressed, i.e. the compression ratio is less than 20% reduction in size.
    (0, _fflate.unzip)(input, createFlateOptions(options), function (error, files) {
      if (error) {
        reject(error);
      } else {
        resolve(files);
      }
    });
  });
}

/**
 * Creates `fflate` options from `options`.
 * @param  {object} [options]
 * @param  {({ path: string }) => boolean} [options.filter]
 * @return {object}
 */
function createFlateOptions() {
  var _ref = arguments.length > 0 && arguments[0] !== undefined ? arguments[0] : {},
    _filter = _ref.filter;
  return {
    // Ignore certain types of files.
    filter: function filter(file) {
      if (_filter) {
        return _filter({
          path: file.name
        });
      }
      return true;
    }
  };
}
function handleError(error) {
  // This function attempts to guess if a given `error` was thrown by `fflate`.
  //
  // `fflate` doesn't export a `FlateError` class.
  // https://github.com/101arrowz/fflate/issues/290
  // return error instanceof FlateError
  //
  // Here, it attempts to guess if an `error` is a `FlateError`
  // by checking if `error.code` is a `number`.
  //
  if (typeof error.code === 'number') {
    // If `fflate` throws its specific error then it implies that the `.zip` file is not valid.
    throw (0, _UnzipError.createUnzipError)(error);
  } else {
    // Otherwise, it's some kind of an unrelated error.
    throw error;
  }
}
//# sourceMappingURL=unzipFromUint8Array.js.map