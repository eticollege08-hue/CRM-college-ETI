import { Role } from "@prisma/client";

// Same name as the company the multi-tenancy migration creates for pre-existing rows.
export const MOCK_SEED_COMPANY_NAME = "Default company";
// A second tenant so local checks can confirm that companies never see each other's data.
export const MOCK_SEED_SECOND_COMPANY_NAME = "Second company";

export type MockSeedProfile = {
    position: string;
    phoneNumber: string;
    slack: string;
    telegram: string;
    viber: string;
    whatsapp: string;
    discord: string;
    experience: number;
    certifications: string[];
};

export type MockSeedAccount = {
    name: string;
    email: string;
    password: string;
    roleKey: Role;
    companyName: string;
    managerEmail?: string;
    profile: MockSeedProfile;
};

// Position, experience and certifications follow the role word in the account name.
const SEED_ROLE_PROFILES: Record<
    string,
    Pick<MockSeedProfile, "position" | "experience" | "certifications">
> = {
    Owner: {
        position: "Chief Executive Officer",
        experience: 12,
        certifications: ["MBA", "PMP"],
    },
    "Senior Manager": {
        position: "Senior Project Manager",
        experience: 8,
        certifications: ["PMP", "Scrum Master"],
    },
    Manager: { position: "Project Manager", experience: 6, certifications: ["Scrum Master"] },
    Recruiter: {
        position: "Recruiter",
        experience: 4,
        certifications: ["Certified Talent Sourcer"],
    },
    HR: { position: "HR Specialist", experience: 5, certifications: ["SHRM-CP"] },
    Worker: {
        position: "Software Engineer",
        experience: 3,
        certifications: ["AWS Cloud Practitioner"],
    },
};

// Fake but well-formed contacts derived from the account number and name, never real people.
function createProfile(name: string, accountNumber: number): MockSeedProfile {
    const roleWord =
        Object.keys(SEED_ROLE_PROFILES)
            .sort((first, second) => second.length - first.length)
            .find((word) => name.includes(word)) ?? "Worker";
    const handle = name.toLowerCase().replace(/[^a-z0-9]+/g, ".");
    const phoneNumber = `+380 67 555 ${String(accountNumber)
        .padStart(4, "0")
        .replace(/^(\d{2})/, "$1 ")}`;
    return {
        ...SEED_ROLE_PROFILES[roleWord],
        phoneNumber,
        slack: `@${handle}`,
        telegram: `@${handle.replaceAll(".", "_")}`,
        viber: phoneNumber,
        whatsapp: phoneNumber,
        discord: handle.replaceAll(".", "_"),
    };
}

function createAccount(
    name: string,
    accountNumber: number,
    roleKey: Role,
    companyName: string,
    managerEmail?: string,
): MockSeedAccount {
    return {
        name,
        email: `example${accountNumber}@example.com`,
        password: `somepassWord${accountNumber}`,
        roleKey,
        companyName,
        ...(managerEmail ? { managerEmail } : {}),
        profile: createProfile(name, accountNumber),
    };
}

function createAdditionalAccounts(
    companyName: string,
    namePrefix: string,
    firstAccountNumber: number,
    rootEmail: string,
): MockSeedAccount[] {
    const accounts: MockSeedAccount[] = [];
    let accountNumber = firstAccountNumber;

    // Each company has a single OWNER; every group is led by a senior manager under that owner.
    for (let group = 2; group <= 4; group += 1) {
        const leadEmail = `example${accountNumber}@example.com`;
        accounts.push(
            createAccount(
                `${namePrefix} Senior Manager ${group}`,
                accountNumber,
                Role.MANAGER,
                companyName,
                rootEmail,
            ),
        );
        accountNumber += 1;

        const managerEmail = `example${accountNumber}@example.com`;
        accounts.push(
            createAccount(
                `${namePrefix} Manager ${group}`,
                accountNumber,
                Role.MANAGER,
                companyName,
                leadEmail,
            ),
        );
        accountNumber += 1;

        for (const [roleKey, roleName] of [
            [Role.RECRUITER, "Recruiter"],
            [Role.HR, "HR"],
            [Role.WORKER, "Worker"],
        ] as const) {
            accounts.push(
                createAccount(
                    `${namePrefix} ${roleName} ${group}`,
                    accountNumber,
                    roleKey,
                    companyName,
                    managerEmail,
                ),
            );
            accountNumber += 1;
        }
    }

    return accounts;
}

function createCompanyCore(
    companyName: string,
    namePrefix: string,
    firstAccountNumber: number,
): MockSeedAccount[] {
    const ownerEmail = `example${firstAccountNumber}@example.com`;
    const managerEmail = `example${firstAccountNumber + 1}@example.com`;
    return [
        createAccount(`${namePrefix} Owner`, firstAccountNumber, Role.OWNER, companyName),
        createAccount(
            `${namePrefix} Manager`,
            firstAccountNumber + 1,
            Role.MANAGER,
            companyName,
            ownerEmail,
        ),
        createAccount(
            `${namePrefix} Recruiter`,
            firstAccountNumber + 2,
            Role.RECRUITER,
            companyName,
            managerEmail,
        ),
        createAccount(
            `${namePrefix} HR`,
            firstAccountNumber + 3,
            Role.HR,
            companyName,
            managerEmail,
        ),
        createAccount(
            `${namePrefix} Worker`,
            firstAccountNumber + 4,
            Role.WORKER,
            companyName,
            managerEmail,
        ),
    ];
}

// Public mock credentials for local role testing, never for production.
export const MOCK_SEED_ACCOUNTS: MockSeedAccount[] = [
    ...createCompanyCore(MOCK_SEED_COMPANY_NAME, "Example", 1),
    ...createCompanyCore(MOCK_SEED_SECOND_COMPANY_NAME, "Second", 6),
    ...createAdditionalAccounts(MOCK_SEED_COMPANY_NAME, "Example", 11, "example1@example.com"),
    ...createAdditionalAccounts(
        MOCK_SEED_SECOND_COMPANY_NAME,
        "Second",
        26,
        "example6@example.com",
    ),
];

export type MockSeedProject = {
    title: string;
    description: string;
    ownerEmail: string;
    budget: string | null;
    deadline: string | null;
    links: string[];
    teamEmails: string[];
};

// Mock projects for local checks; each owner and team member must belong to the same company.
export const MOCK_SEED_PROJECTS: MockSeedProject[] = [
    {
        title: "CRM Platform",
        description: "Internal CRM for employees, teams, hierarchy and projects.",
        ownerEmail: "example1@example.com",
        budget: "15000.00",
        deadline: "2027-03-31",
        links: ["https://github.com/example/crm", "https://example.com/crm-roadmap"],
        teamEmails: ["example2@example.com", "example3@example.com", "example5@example.com"],
    },
    {
        title: "Office Relocation",
        description: "Move the team to the new office and set up the workplace.",
        ownerEmail: "example2@example.com",
        budget: null,
        deadline: null,
        links: [],
        teamEmails: ["example4@example.com"],
    },
    {
        title: "Customer Portal",
        description: "Public portal for customers to track their requests.",
        ownerEmail: "example6@example.com",
        budget: "8500.50",
        deadline: "2027-06-15",
        links: ["https://example.com/portal"],
        teamEmails: ["example7@example.com", "example8@example.com", "example10@example.com"],
    },
];

export type MockSeedEstimate = {
    name: string;
    description: string;
    // The estimate belongs to this account's company.
    createdByEmail: string;
    timeMin: number;
    timeMax: number;
    paymentMin: number;
    paymentMax: number;
    currency: "USD" | "EUR" | "GBP" | "UAH";
    // Titles from MOCK_SEED_PROJECTS of the same company; other projects see the estimate disabled.
    enabledInProjects: string[];
};

// Mock estimates for local checks of the per-project status.
export const MOCK_SEED_ESTIMATES: MockSeedEstimate[] = [
    {
        name: "Authentication",
        description: "Login, logout, password hashing and rate limiting.",
        createdByEmail: "example1@example.com",
        timeMin: 16,
        timeMax: 24,
        paymentMin: 800,
        paymentMax: 1200,
        currency: "USD",
        enabledInProjects: ["CRM Platform"],
    },
    {
        name: "Employee directory",
        description: "Employee list with search, filters and profile pages.",
        createdByEmail: "example1@example.com",
        timeMin: 24,
        timeMax: 40,
        paymentMin: 1200,
        paymentMax: 2000,
        currency: "USD",
        enabledInProjects: ["CRM Platform"],
    },
    {
        name: "Calendar integration",
        description: "Events, leave requests and Google Calendar sync.",
        createdByEmail: "example1@example.com",
        timeMin: 32,
        timeMax: 48,
        paymentMin: 1600,
        paymentMax: 2400,
        currency: "USD",
        enabledInProjects: ["CRM Platform", "Office Relocation"],
    },
    {
        name: "Workplace setup",
        description: "Desks, network and equipment in the new office.",
        createdByEmail: "example2@example.com",
        timeMin: 40,
        timeMax: 60,
        paymentMin: 3000,
        paymentMax: 4500,
        currency: "EUR",
        enabledInProjects: ["Office Relocation"],
    },
    {
        name: "Reporting dashboard",
        description: "Charts for workload, budgets and deadlines.",
        createdByEmail: "example1@example.com",
        timeMin: 20,
        timeMax: 32,
        paymentMin: 1000,
        paymentMax: 1600,
        currency: "USD",
        enabledInProjects: [],
    },
    {
        name: "Request tracking",
        description: "Customers create requests and follow their status.",
        createdByEmail: "example6@example.com",
        timeMin: 30,
        timeMax: 45,
        paymentMin: 50000,
        paymentMax: 75000,
        currency: "UAH",
        enabledInProjects: ["Customer Portal"],
    },
    {
        name: "Email notifications",
        description: "Status change emails for customers.",
        createdByEmail: "example6@example.com",
        timeMin: 8,
        timeMax: 12,
        paymentMin: 400,
        paymentMax: 600,
        currency: "USD",
        enabledInProjects: [],
    },
];
