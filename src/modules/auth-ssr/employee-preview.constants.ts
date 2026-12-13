import { HOME_PREVIEW } from "./home-preview.constants.js";

export const EMPLOYEE_HOME_PREVIEW = {
    preview: true,
    employeePreview: true,
    greeting: HOME_PREVIEW.greeting,
    date: HOME_PREVIEW.date,
    updated: HOME_PREVIEW.updated,
    counts: { All: 7, Overdue: 1, Urgent: 1, Current: 5 },
    taskCaption: HOME_PREVIEW.taskCaption,
    tasks: [
        {
            title: "Submit last week’s timesheet",
            description: "30 Nov–6 Dec · 8 hours missing",
            priority: "Overdue",
            date: "2 days overdue",
        },
        {
            title: "Sign your updated agreement",
            description: "Employment documents · signature required",
            priority: "Urgent",
            date: "Today, 17:00",
        },
        {
            title: "Complete the security training",
            description: "Learning · 20-minute course",
            priority: "Current",
            date: "Due tomorrow",
            label: "Review",
        },
        {
            title: "Review the sprint handoff",
            description: "Website redesign · assigned by Maria Garcia",
            priority: "Current",
            date: "Due 14 Dec",
            label: "Review",
        },
        {
            title: "Confirm your contact details",
            description: "Employee profile · annual review",
            priority: "Current",
            date: "Due 15 Dec",
        },
        {
            title: "Prepare a progress update",
            description: "Website redesign · sprint review",
            priority: "Current",
            date: "Due 16 Dec",
        },
        {
            title: "Confirm your holiday schedule",
            description: "Team calendar · December",
            priority: "Current",
            date: "Due 17 Dec",
        },
    ],
    activityCaption: "Updates relevant to you · Today, 10 Dec",
    activityTotal: 8,
    activity: [
        {
            initials: "MG",
            title: "Maria Garcia",
            action: "approved your leave",
            body: "18 Dec · annual leave · 1 day",
            time: "10:42",
        },
        {
            initials: "LA",
            title: "Liam Anderson",
            action: "uploaded a document",
            body: "Updated personal information",
            time: "10:20",
        },
        {
            initials: "DK",
            title: "Daniel Kim",
            action: "updated your profile",
            body: "Emergency contact confirmed",
            time: "09:45",
        },
    ],
};
