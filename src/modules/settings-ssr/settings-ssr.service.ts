import { invoiceService } from "#modules/invoices/invoice.service.js";
import { timeTypeService } from "#modules/time-types/time-type.service.js";

export const settingsPageService = {
    async getPageData(companyId: string) {
        const [timeTypes, seller, numbering] = await Promise.all([
            timeTypeService.getAll(companyId),
            invoiceService.settings(companyId),
            invoiceService.defaults(companyId),
        ]);

        return {
            workTypes: timeTypes.filter((type) => type.type === "WORK"),
            leaveTypes: timeTypes.filter((type) => type.type === "LEAVE"),
            invoiceSeller: seller,
            invoiceDefaults: numbering.defaults,
            invoiceNextNumber: numbering.nextNumber,
        };
    },
};
