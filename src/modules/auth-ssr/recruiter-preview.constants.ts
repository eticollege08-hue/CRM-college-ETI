import { HOME_PREVIEW } from "./home-preview.constants.js";

export const RECRUITER_HOME_PREVIEW = {
    preview: true,
    recruiterPreview: true,
    greeting: HOME_PREVIEW.greeting,
    date: HOME_PREVIEW.date,
    updated: HOME_PREVIEW.updated,
    counts: { All: 10, Overdue: 1, Urgent: 1, Current: 8 },
    taskCaption: HOME_PREVIEW.taskCaption,
    tasks: [
        {
            title: "Follow up on Emma’s offer",
            description: "Emma Devis · Product designer",
            priority: "Overdue",
            date: "1 day overdue",
        },
        {
            title: "Prepare Noah’s interview",
            description: "Noah Williams · Frontend engineer",
            priority: "Urgent",
            date: "Today, 14:00",
        },
        {
            title: "Review the new applications",
            description: "Frontend engineer · 8 new candidates",
            priority: "Current",
            date: "Due tomorrow",
            label: "Review",
        },
        {
            title: "Collect interview feedback",
            description: "Mia Thompson · Product manager",
            priority: "Current",
            date: "Due 14 Dec",
            label: "Review",
        },
        ...[
            "Confirm interview times",
            "Review design portfolios",
            "Share the candidate shortlist",
            "Schedule reference calls",
            "Prepare the offer letter",
            "Update vacancy descriptions",
        ].map((title, index) => ({
            title,
            description: "Recruiting · assigned vacancies",
            priority: "Current",
            date: `Due ${15 + index} Dec`,
        })),
    ],
    activityCaption: "Your assigned vacancies · Today, 10 Dec",
    activityTotal: 21,
    activity: [
        {
            initials: "RT",
            title: "Robert Taylor",
            action: "added interview feedback",
            body: "Noah Williams · Frontend engineer",
            time: "10:42",
        },
        {
            initials: "AW",
            title: "Ava Wilson",
            action: "moved a candidate to interview",
            body: "Oliver Brown · Product designer",
            time: "10:16",
        },
        {
            initials: "SM",
            title: "Sophia Martinez",
            action: "sent an offer",
            body: "Mia Thompson · Product manager",
            time: "09:48",
        },
    ],
};
