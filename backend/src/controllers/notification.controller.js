// Controller: in-app notifications.
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as notificationService from '../services/notification.service.js';

export async function listMine(req, res, next) {
  try {
    const { items, meta } = await notificationService.listMine(req.user, req.query);
    sendSuccess(res, { data: { notifications: items, unreadCount: meta.unreadCount }, meta });
  } catch (err) {
    next(err);
  }
}

export async function listAll(req, res, next) {
  try {
    const { items, meta } = await notificationService.listAll(req.query);
    sendSuccess(res, { data: { notifications: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const notification = await notificationService.broadcast(req.body, req.user);
    sendCreated(res, { notification }, 'Notification sent.');
  } catch (err) {
    next(err);
  }
}

export async function markRead(req, res, next) {
  try {
    const data = await notificationService.markRead(req.params.id, req.user);
    sendSuccess(res, { data, message: 'Marked as read.' });
  } catch (err) {
    next(err);
  }
}

export async function markAllRead(req, res, next) {
  try {
    const data = await notificationService.markAllRead(req.user);
    sendSuccess(res, { data, message: 'All notifications marked as read.' });
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    const data = await notificationService.deleteNotification(req.params.id, req.user);
    sendSuccess(res, { data, message: 'Notification deleted.' });
  } catch (err) {
    next(err);
  }
}
