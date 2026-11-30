import { DEFAULT_PAYROLL_START_DAYS } from "#utils/payroll-period.util.js";

import { payrollSettingsRepository } from "./payroll-settings.repository.js";

import type { Prisma } from "@prisma/client";
import type { PayrollSettingsRepository } from "./payroll-settings.repository.js";
import type { PayrollSettingsUpdateInput } from "./payroll-settings.types.js";

export class PayrollSettingsService {
    constructor(
        private readonly repository: PayrollSettingsRepository = payrollSettingsRepository,
    ) {}

    // A company that never saved settings pays monthly from the 1st.
    async get(companyId: string) {
        const settings = await this.repository.get(companyId);

        return { startDays: settings?.startDays ?? DEFAULT_PAYROLL_START_DAYS };
    }

    async getStartDays(companyId: string, tx: Prisma.TransactionClient) {
        const settings = await this.repository.get(companyId, tx);

        return settings?.startDays ?? DEFAULT_PAYROLL_START_DAYS;
    }

    // Payrolls already opened keep their dates; the new days shape the payrolls opened later.
    async update(companyId: string, { startDays }: PayrollSettingsUpdateInput) {
        const saved = await this.repository.upsert(
            companyId,
            [...startDays].sort((a, b) => a - b),
        );

        return { startDays: saved.startDays };
    }
}

export const payrollSettingsService = new PayrollSettingsService();
