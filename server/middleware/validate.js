const { validationResult } = require('express-validator');

// Runs after express-validator chains; returns the first problem in plain words.
function validate(req, res, next) {
    const result = validationResult(req);
    if (result.isEmpty()) return next();
    const first = result.array({ onlyFirstError: true })[0];
    return res.status(400).json({
        success: false,
        error: first.msg,
        field: first.path
    });
}

module.exports = validate;
