import prisma from "#config/prisma.config.js";

import type { PrismaClient } from "@prisma/client";

type Owner = {
    companyId: string;
    userAccountId: string;
};

export class EmailNotificationsRepository {
    constructor(private readonly db: PrismaClient = prisma) {}

    find({ companyId, userAccountId }: Owner) {
        return this.db.userAccount.findFirst({
            where: { id: userAccountId, companyId },
            select: { email: true, emailNotificationsEnabled: true },
        });
    }

    setSubscribed({ companyId, userAccountId }: Owner, subscribed: boolean) {
        return this.db.userAccount.updateMany({
            where: { id: userAccountId, companyId },
            data: { emailNotificationsEnabled: subscribed },
        });
    }
}

export const emailNotificationsRepository = new EmailNotificationsRepository();
