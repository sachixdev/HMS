// Controller: hospital settings.
import { sendSuccess } from '../utils/response.js';
import * as settingsService from '../services/settings.service.js';

export async function list(req, res, next) {
  try {
    const settings = req.user?.role === 'ADMIN'
      ? await settingsService.listAllSettings()
      : await settingsService.getPublicSettings();
    sendSuccess(res, { data: { settings } });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const settings = await settingsService.updateSettings(req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: { settings }, message: 'Settings saved.' });
  } catch (err) {
    next(err);
  }
}
