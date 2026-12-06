import { notificationsRepository } from "./notifications.repository.js";
import { notificationInputSchema } from "./notifications.schema.js";
import type { NotificationsRepository } from "./notifications.repository.js";
import type { NotificationInput, NotificationPage, Recipient } from "./notifications.types.js";
export class NotificationsService {
    constructor(private readonly repository: NotificationsRepository = notificationsRepository) {}
    create(input: NotificationInput) {
        return this.repository.create(notificationInputSchema.parse(input));
    }
    async list(recipient: Recipient, query: NotificationPage) {
        const rows = await this.repository.list(recipient, query);
        return {
            notifications: rows.slice(0, query.limit),
            page: query.page,
            limit: query.limit,
            hasNext: rows.length > query.limit,
        };
    }
    unreadCount(recipient: Recipient) {
        return this.repository.unreadCount(recipient);
    }
    markRead(recipient: Recipient, id: string) {
        return this.repository.markRead(recipient, id);
    }
    markAllRead(recipient: Recipient) {
        return this.repository.markAllRead(recipient);
    }
}
export const notificationsService = new NotificationsService();
