import { roomsService } from "#modules/rooms/rooms.service.js";

export const roomsPageService = {
    async getPageData(companyId: string) {
        const [rooms, tags] = await Promise.all([
            roomsService.getAll(companyId),
            roomsService.getTagCatalog(companyId),
        ]);
        return { rooms, tags };
    },
};
