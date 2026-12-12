import { timeTypeService } from "#modules/time-types/time-type.service.js";

export const settingsPageService = {
    async getPageData(companyId: string) {
        const timeTypes = await timeTypeService.getAll(companyId);

        return {
            workTypes: timeTypes.filter((type) => type.type === "WORK"),
            leaveTypes: timeTypes.filter((type) => type.type === "LEAVE"),
        };
    },
};
