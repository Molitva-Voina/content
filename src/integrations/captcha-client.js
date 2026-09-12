const settings = require("../config/settings");
const { errors } = require("../errors/app-error");

async function verifyCaptcha(token, remoteIp) {
  if (
    settings.integrations.captchaBypass &&
    settings.api.nodeEnv !== "production"
  )
    return true;
  if (!token)
    throw errors.unprocessable("CAPTCHA_REQUIRED", "Требуется CAPTCHA");
  if (
    !settings.integrations.captchaVerifyUrl ||
    !settings.integrations.captchaSecret
  ) {
    throw errors.unavailable("CAPTCHA_NOT_CONFIGURED", "CAPTCHA не настроена");
  }
  const response = await fetch(settings.integrations.captchaVerifyUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      token,
      secret: settings.integrations.captchaSecret,
      remoteIp,
    }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok)
    throw errors.unavailable(
      "CAPTCHA_UNAVAILABLE",
      "CAPTCHA provider недоступен",
    );
  const result = await response.json();
  if (!result.success)
    throw errors.unprocessable("CAPTCHA_INVALID", "CAPTCHA не пройдена");
  return true;
}

module.exports = { verifyCaptcha };
