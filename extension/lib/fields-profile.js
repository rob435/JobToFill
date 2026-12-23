/*
 * JobToFill — field rules, the profile: a new profile's shape and the upgrade of one saved by an older version. One of
 * the parts lib/fields.js puts together (loaded before it, in the order background.js lists them).
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});
  const U = JTF.util;
  const P = (JTF.fieldParts = JTF.fieldParts || {});

  function blankEducation() {
    return {
      school: '',
      degree: '',
      field: '',
      gpa: '',
      accredited: '',
      // UK degree class, expected or achieved: "2:1", "First"; "Distinction" or "Merit" for a master's.
      classification: '',
      location: '',
      startDate: '',
      endDate: '',
    };
  }

  function blankExperience() {
    return {
      company: '',
      title: '',
      location: '',
      employerPhone: '',
      startDate: '',
      endDate: '',
      current: false,
      description: '',
      reasonForLeaving: '',
    };
  }

  function blankCustomAnswer() {
    return {
      id: U.uid(),
      question: '',
      answer: '',
      scope: 'any',
      host: '',
      matchMode: 'smart',
      source: 'manual',
      updatedAt: '',
    };
  }

  function createProfile(name) {
    return {
      id: U.uid(),
      name: name || 'My profile',
      personal: {
        prefix: '',
        firstName: '',
        middleName: '',
        lastName: '',
        hometown: '',
        preferredName: '',
        pronouns: '',
        dob: '',
        nationality: '',
        username: '',
        displayName: '',
        organization: '',
      },
      contact: {
        email: '',
        alternateEmail: '',
        // A university or school address, for "Your primary college/university/school email".
        schoolEmail: '',
        phoneCountryCode: '',
        phone: '',
        phoneType: 'Mobile',
        preferredContact: 'Email',
      },
      address: {
        line1: '',
        line2: '',
        city: '',
        state: '',
        postalCode: '',
        country: '',
        organization: '',
        deliveryInstructions: '',
      },
      billing: {
        sameAsShipping: true,
        firstName: '',
        lastName: '',
        organization: '',
        line1: '',
        line2: '',
        city: '',
        state: '',
        postalCode: '',
        country: '',
        phone: '',
      },
      links: { linkedin: '', github: '', portfolio: '', website: '', twitter: '' },
      job: {
        yearsExperience: '',
        experienceNotes: '',
        languageMonths: '',
        strongestLanguage: '',
        interviewLanguage: '',
        achievements: '',
        placementType: '',
        departments: '',
        employmentType: '',
        internshipLength: '',
        nightsWeekends: '',
        satScore: '',
        actScore: '',
        furtherEducation: '',
        authorized: '',
        sponsorship: '',
        relocate: '',
        over18: '',
        salary: '',
        noticePeriod: '',
        nonCompete: '',
        startDate: '',
        // A blank one counts as LinkedIn too (see DEFS['job.referralSource']). `referralDefault`: this one is nobody's
        // choice, and a job opened from Trackr was heard of there. Gone once you write your own.
        referralSource: 'LinkedIn',
        referralDefault: true,
        locations: '',
        otherOffers: '',
        // Countries you have the right to work in (blank: your nationality, and where you live if authorised).
        workCountries: '',
        // Happy to work in the office / on site full time; need adjustments in the recruitment process.
        onsite: '',
        adjustments: '',
        // Security clearance (defence / engineering): the level you hold, and whether you could get one.
        clearance: '',
        clearanceEligible: '',
        // "Do you hold a full UK driving licence?": Full, Provisional or No.
        drivingLicence: '',
      },
      eeo: {
        gender: '',
        race: '',
        hispanic: '',
        veteran: '',
        disability: '',
        sexualOrientation: '',
        genderIdentitySame: '',
        religion: '',
        neurodivergent: '',
        maritalStatus: '',
        // UK social-mobility monitoring
        schoolType: '',
        freeSchoolMeals: '',
        parentsDegree: '',
        parentOccupation: '',
        postcodeAt14: '',
        careLeaver: '',
        carer: '',
        refugee: '',
        bursary: '',
      },
      // Conflicts of interest (banks and law firms ask these)
      compliance: {
        previouslyEmployed: '',
        previouslyApplied: '',
        relatives: '',
        relativesDetails: '',
        governmentOfficial: '',
        familyGovernmentOfficial: '',
        governmentDetails: '',
        // Declarations: a criminal conviction; regulatory or disciplinary action (fined, suspended, barred, a licence
        // revoked, charges pending)
        criminal: '',
        regulatory: '',
      },
      // Interview and assessment slots you can do: weekdays, hours, and dates you can't ("12–23 January 2027").
      availability: { days: 'Mon, Tue, Wed, Thu, Fri', from: '08:00', to: '20:00', unavailable: '' },
      education: [blankEducation()],
      experience: [blankExperience()],
      skills: '',
      languages: '',
      summary: '',
      coverLetter: '',
      customAnswers: [],
      // Your story (Settings › Your story): more than a one-page CV holds, for letters, emails and answers to write
      // from (letter.storyText). Never filled into a form.
      story: { projects: '', achievements: '', motivation: '', moments: '', interests: '' },
    };
  }

  // Settings may be open in two tabs before either writes an upgraded profile. Both need
  // the same IDs for the existing rows. New entries get a fresh ID when the user adds them.
  function upgradeRows(rows, blank, kind) {
    if (!Array.isArray(rows)) return [];
    const reserved = new Set(rows.map((row) => row?.id));
    const used = new Set();
    return rows.map((row, i) => {
      let id = row?.id;
      if (typeof id !== 'string' || !id.trim() || used.has(id)) {
        id = `legacy-${kind}-${i}`;
        while (reserved.has(id) || used.has(id)) id += '-';
      }
      used.add(id);
      return { ...U.mergeDefaults(row, blank()), id };
    });
  }

  /** Bring a stored profile up to the current schema without touching user data. */
  function upgradeProfile(profile) {
    const template = createProfile();
    delete template.id;
    delete template.name;
    // (A "LinkedIn" stored before its default was told apart may be your choice.)
    if (profile?.job && !('referralDefault' in profile.job)) delete template.job.referralDefault;
    const p = U.mergeDefaults(profile || {}, template);
    if (!p.id) p.id = U.uid();
    if (!p.name) p.name = 'My profile';
    p.education = upgradeRows(p.education, blankEducation, 'education');
    p.experience = upgradeRows(p.experience, blankExperience, 'experience');
    p.customAnswers = upgradeRows(p.customAnswers, blankCustomAnswer, 'answer');
    return p;
  }

  Object.assign(P, { blankCustomAnswer, blankEducation, blankExperience, createProfile, upgradeProfile });
})(typeof globalThis !== 'undefined' ? globalThis : this);
