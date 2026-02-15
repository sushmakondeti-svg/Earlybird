function statusFromError(err, fallbackStatus = 500) {
    const statusCode = Number(err?.statusCode || err?.status);
    if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599) {
        return statusCode;
    }

    const code = String(err?.code || '').toUpperCase();
    if (code === 'INVALID_PAYLOAD' || code === 'INVALID_MONTH' || code === 'VALIDATION_ERROR') {
        return 400;
    }
    if (code === 'NOT_FOUND') {
        return 404;
    }
    if (code === 'CONFLICT') {
        return 409;
    }

    return fallbackStatus;
}

function messageFromError(err, fallbackMessage = 'Internal Server Error') {
    const message = String(err?.message || '').trim();
    return message || fallbackMessage;
}

function toErrorPayload(err, options = {}) {
    return {
        error: messageFromError(err, options.fallbackMessage || 'Internal Server Error')
    };
}

function sendError(res, err, options = {}) {
    const status = statusFromError(err, options.fallbackStatus || 500);
    const payload = toErrorPayload(err, options);
    return res.status(status).json(payload);
}

module.exports = {
    statusFromError,
    messageFromError,
    toErrorPayload,
    sendError
};
