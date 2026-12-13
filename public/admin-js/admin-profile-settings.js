import { supabase } from './supabase.js';

const dialog = document.getElementById('profileDialog');
const openButton = document.getElementById('openProfileDialog');
const closeButton = document.getElementById('closeProfileDialog');

const contactForm = document.getElementById('profileContactForm');

const status = document.getElementById('profileStatus');
const profileToast = document.getElementById('profileToast');
const profileToastTitle = document.getElementById('profileToastTitle');
const profileToastMessage = document.getElementById('profileToastMessage');
const closeProfileToast = document.getElementById('closeProfileToast');

const saveContactButton = document.getElementById('saveProfileContact');

const fields = {
  phone: document.getElementById('profilePhone'),
  address: document.getElementById('profileAddress'),
};

const phoneError = document.getElementById('phoneError');

let signedInUser = null;
let profileToastTimer = null;
let profileClosing = false;

function showProfileToast(message, title = 'Changes saved', state = 'success') {
  if (!profileToast || !profileToastTitle || !profileToastMessage) {
    console.error('Profile notification elements are missing.');
    return;
  }

  clearTimeout(profileToastTimer);

  profileToastTitle.textContent = title;
  profileToastMessage.textContent = message;
  profileToast.dataset.state = state;
  profileToast.hidden = false;

  profileToastTimer = window.setTimeout(() => {
    profileToast.hidden = true;
  }, 4000);
}

function hideProfileToast() {
  clearTimeout(profileToastTimer);

  if (profileToast) {
    profileToast.hidden = true;
  }
}

closeProfileToast?.addEventListener('click', hideProfileToast);

function showStatus(message, state = 'info') {
  if (!status) return;

  status.textContent = message;
  status.dataset.state = state;
  status.hidden = false;
}

function setBusy(button, busy, label) {
  if (!button) return;

  button.disabled = busy;

  if (busy) {
    button.dataset.originalLabel = button.textContent;
    button.textContent = label;
  } else if (button.dataset.originalLabel) {
    button.textContent = button.dataset.originalLabel;
    delete button.dataset.originalLabel;
  }
}

function formatPhoneNumber(value) {
  const digits = value.replace(/\D/g, '').slice(0, 11);

  if (digits.length <= 4) {
    return digits;
  }

  if (digits.length <= 7) {
    return `${digits.slice(0, 4)} ${digits.slice(4)}`;
  }

  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
}

function validatePhoneNumber(value) {
  const digits = value.replace(/\D/g, '');

  if (digits.length === 0) {
    return { valid: true, message: '' };
  }

  if (!digits.startsWith('09')) {
    return {
      valid: false,
      message: 'Phone number must start with 09.'
    };
  }

  if (digits.length < 11) {
    return {
      valid: false,
      message: `Incomplete phone number. ${11 - digits.length} digit(s) remaining.`
    };
  }

  if (digits.length > 11) {
    return {
      valid: false,
      message: 'Phone number must not exceed 11 digits.'
    };
  }

  return { valid: true, message: '' };
}

function updatePhoneValidation() {
  if (!fields.phone) return false;

  const result = validatePhoneNumber(fields.phone.value);

  fields.phone.setCustomValidity(
    result.valid ? '' : result.message
  );

  fields.phone.setAttribute(
    'aria-invalid',
    String(!result.valid)
  );

  if (phoneError) {
    phoneError.textContent = result.message;
    phoneError.hidden = result.valid;
  }

  fields.phone.classList.toggle('is-invalid', !result.valid);

  return result.valid;
}

fields.phone?.addEventListener('input', () => {
  fields.phone.value = formatPhoneNumber(fields.phone.value);
  updatePhoneValidation();
});

fields.phone?.addEventListener('blur', updatePhoneValidation);

async function loadProfile() {
  const { data: authData, error: authError } =
    await supabase.auth.getUser();

  if (authError) throw authError;

  if (!authData?.user) {
    throw new Error('Your session has expired. Please sign in again.');
  }

  signedInUser = authData.user;

  const { data: profile, error: profileError } =
    await supabase
      .from('profiles')
      .select('id, name, email, role, phone_number, address')
      .eq('id', signedInUser.id)
      .single();

  if (profileError) throw profileError;

  if (!profile || profile.id !== signedInUser.id) {
    throw new Error('Your profile could not be verified.');
  }

  if (profile.role !== 'admin') {
    throw new Error('This profile page is for Admin accounts only.');
  }

  const role = 'Admin';
  const name = document.getElementById('profileName');
  const email = document.getElementById('profileEmail');
  const roleText = document.getElementById('profileRole');

  if (name) name.textContent = profile.name || 'Not provided';

  if (email) {
    email.textContent =
      profile.email || signedInUser.email || 'Not available';
  }

  if (roleText) roleText.textContent = role;

  if (fields.phone) {
    fields.phone.value = formatPhoneNumber(profile.phone_number || '');
    updatePhoneValidation();
  }

  if (fields.address) {
    fields.address.value = profile.address || '';
  }

  const identityName = document.getElementById('profileIdentityName');
  const identityEmail = document.getElementById('profileIdentityEmail');
  const identityRole = document.getElementById('profileIdentityRole');

  if (identityName) {
    identityName.textContent = profile.name || 'CropTrack Admin';
  }

  if (identityEmail) {
    identityEmail.textContent =
      profile.email || signedInUser.email || 'Not available';
  }

  if (identityRole) identityRole.textContent = role;
}

function openProfileDialog() {
  if (!dialog || dialog.open) return;

  profileClosing = false;
  dialog.classList.remove('is-closing');

  openButton?.setAttribute('aria-expanded', 'true');

  dialog.showModal();
  closeButton?.focus();

  showStatus('Loading your account information...');

  loadProfile()
    .then(() => {
      showStatus('Your account information has been loaded.', 'success');
    })
    .catch((error) => {
      console.error('Profile loading failed:', error);

      showStatus(
        error.message || 'Unable to load your profile.',
        'error'
      );
    });
}

async function closeProfileDialog() {
  if (!dialog?.open || profileClosing) return;

  profileClosing = true;
  dialog.classList.add('is-closing');

  const prefersReducedMotion = window.matchMedia(
    '(prefers-reduced-motion: reduce)'
  ).matches;

  if (!prefersReducedMotion) {
    await new Promise((resolve) => {
      let completed = false;

      const finish = () => {
        if (completed) return;

        completed = true;
        dialog.removeEventListener('animationend', onAnimationEnd);
        clearTimeout(fallback);
        resolve();
      };

      const onAnimationEnd = (event) => {
        if (
          event.target === dialog &&
          event.animationName.includes('profile-')
        ) {
          finish();
        }
      };

      const fallback = window.setTimeout(finish, 250);

      dialog.addEventListener('animationend', onAnimationEnd);
    });
  }

  dialog.classList.remove('is-closing');
  dialog.close();
  profileClosing = false;
}

openButton?.addEventListener('click', openProfileDialog);
closeButton?.addEventListener('click', closeProfileDialog);

dialog?.addEventListener('click', (event) => {
  if (event.target === dialog) {
    closeProfileDialog();
  }
});

dialog?.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeProfileDialog();
});

dialog?.addEventListener('close', () => {
  openButton?.setAttribute('aria-expanded', 'false');
  openButton?.focus();
});

contactForm?.addEventListener('submit', async (event) => {
  event.preventDefault();

  if (!signedInUser) {
    showStatus('Please reopen your profile and try again.', 'error');
    return;
  }

  if (!updatePhoneValidation()) {
    fields.phone?.focus();
    showStatus('Please correct your phone number before saving.', 'error');
    return;
  }

  const phoneNumber = fields.phone.value.replace(/\D/g, '');
  const address = fields.address.value.trim();

  setBusy(saveContactButton, true, 'Saving...');

  try {
    const { data, error } = await supabase
      .from('profiles')
      .update({
        phone_number: phoneNumber || null,
        address: address || null
      })
      .eq('id', signedInUser.id)
      .select('id, phone_number, address')
      .single();

    if (error) throw error;

    if (!data || data.id !== signedInUser.id) {
      throw new Error('The profile update could not be confirmed.');
    }

    showStatus('Your contact information has been saved.', 'success');

    showProfileToast(
      'Your phone number and address have been updated successfully.',
      'Contact information saved'
    );
  } catch (error) {
    console.error('Profile contact update failed:', error);

    showStatus(
      error.message || 'Unable to save your contact information.',
      'error'
    );

    showProfileToast(
      error.message || 'Unable to save your contact information.',
      'Save failed',
      'error'
    );
  } finally {
    setBusy(saveContactButton, false);
  }
});