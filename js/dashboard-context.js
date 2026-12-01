// Shares the verified CropTrack account information across dashboard modules.

let currentContext = null;
let resolveContextReady;

// Other modules wait for this promise until authentication is complete.
const contextReady = new Promise((resolve) => {
    resolveContextReady = resolve;
});

// Creates a verified context using the Supabase user and matching profile.
export function buildDashboardContext(profile, user) {
    if (!profile || !user?.id) {
        throw new TypeError(
            'A valid CropTrack profile and user are required.'
        );
    }

    // Prevents a profile from being associated with a different user.
    if (profile.id && profile.id !== user.id) {
        throw new Error(
            'CropTrack profile does not match the authenticated user.'
        );
    }

    const role = profile.role;

    // Only the supported account roles can access this dashboard.
    if (role !== 'farmer' && role !== 'admin') {
        throw new Error(
            `Unsupported CropTrack role: ${role ?? 'missing'}`
        );
    }

    // Object.freeze prevents other modules from accidentally changing the role.
    return Object.freeze({
        userId: user.id,
        email: user.email || profile.email || '',
        name: profile.name?.trim() || '',
        role,
        isFarmer: role === 'farmer',
        isAdmin: role === 'admin',
    });
}

// Publishes the verified account context and releases waiting modules.
export function setDashboardContext(profile, user) {
    currentContext = buildDashboardContext(profile, user);

    resolveContextReady?.(currentContext);
    resolveContextReady = null;

    return currentContext;
}

// Returns the context immediately or waits for authentication to finish.
export function getDashboardContext() {
    return currentContext
        ? Promise.resolve(currentContext)
        : contextReady;
}

// Applies the correct field visibility rule based on the account role.
export function applyFieldVisibilityScope(query, context) {
    if (!context || (!context.isFarmer && !context.isAdmin)) {
        throw new Error(
            'A verified CropTrack dashboard context is required.'
        );
    }

    // Farmers receive an owner filter.
    // Admins rely on Supabase RLS to access all permitted fields.
    return context.isFarmer
        ? query.eq('user_id', context.userId)
        : query;
}
