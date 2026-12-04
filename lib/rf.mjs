// Pure RF physics, LoRa link budget, and global regional spectrum compliance helpers.
// Zero external dependencies.

const EARTH_RADIUS_KM = 6371.0088;

const LORA_SNR_LIMIT_DB = {
  7: -7.5,
  8: -10.0,
  9: -12.5,
  10: -15.0,
  11: -17.5,
  12: -20.0,
};

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function toDeg(rad) {
  return (rad * 180) / Math.PI;
}

function round(val, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_KM * c;
}

export function initialBearingDeg(lat1, lon1, lat2, lon2) {
  const rLat1 = toRad(lat1);
  const rLat2 = toRad(lat2);
  const dLon = toRad(lon2 - lon1);

  const y = Math.sin(dLon) * Math.cos(rLat2);
  const x =
    Math.cos(rLat1) * Math.sin(rLat2) -
    Math.sin(rLat1) * Math.cos(rLat2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function loraSensitivityDbm(sf = 9, bwKhz = 125) {
  const clampedSf = Math.min(12, Math.max(7, Math.round(Number(sf) || 9)));
  const validBwKhz = Math.max(7.8, Number(bwKhz) || 125);
  const snrLimit = LORA_SNR_LIMIT_DB[clampedSf] ?? -12.5;
  const noiseFigureDb = 6;
  return -174 + 10 * Math.log10(validBwKhz * 1000) + noiseFigureDb + snrLimit;
}

export function freeSpacePathLossDb(distanceKm, freqMhz) {
  const d = Math.max(0.001, Number(distanceKm) || 0.001);
  const f = Math.max(1, Number(freqMhz) || 869.525);
  return 32.44 + 20 * Math.log10(d) + 20 * Math.log10(f);
}

export function fresnelMidpointRadiusM(distanceKm, freqMhz) {
  const d = Math.max(0, Number(distanceKm) || 0);
  const fGhz = Math.max(0.001, (Number(freqMhz) || 869.525) / 1000);
  return 8.656 * Math.sqrt(d / fGhz);
}

export function radioHorizonKm(h1Meters = 15, h2Meters = 15) {
  const h1 = Math.max(1, Number(h1Meters) || 1);
  const h2 = Math.max(1, Number(h2Meters) || 1);
  return 4.12 * (Math.sqrt(h1) + Math.sqrt(h2));
}

export function getRegulatoryProfile(lat, lon) {
  const nLat = Number(lat);
  const nLon = Number(lon);

  // UAE / Dubai (TDRA)
  if (nLat >= 22.5 && nLat <= 26.5 && nLon >= 51.0 && nLon <= 56.6) {
    return {
      region: "Dubai & UAE",
      authority: "UAE TDRA",
      status: "restricted",
      recommendedBands: ["433 MHz (SRD)", "2.4 GHz (SX1280)"],
      restrictedBands: ["868 MHz (EU868)"],
      summary:
        "868 MHz is heavily restricted under UAE TDRA short-range device rules. Sovereign Bifrost deployments rely on 433 MHz or 2.4 GHz (SX1280) plus encrypted RNS IP backhaul.",
    };
  }

  // UK & Ireland (Ofcom IR 2030 / ETSI aligned)
  if (nLat >= 49.5 && nLat <= 61.0 && nLon >= -11.0 && nLon <= 2.0) {
    return {
      region: "UK & Ireland",
      authority: "UK Ofcom IR 2030 / ETSI",
      status: "open",
      recommendedBands: [
        "869.525 MHz (up to 27 dBm ERP, 10% DC)",
        "868.0–868.6 MHz (14 dBm, 1% DC)",
      ],
      restrictedBands: [],
      summary:
        "Ofcom IR 2030 license-exempt SRD band aligned with EU868. 869.525 MHz supports up to 500 mW (27 dBm) ERP at 10% duty cycle.",
    };
  }

  // Europe & Nordics (ETSI EN 300 220)
  if (nLat >= 35.0 && nLat <= 71.5 && nLon >= -11.0 && nLon <= 32.0) {
    return {
      region: "Europe & Nordics",
      authority: "EU ETSI EN 300 220",
      status: "open",
      recommendedBands: [
        "869.525 MHz (up to 27 dBm ERP, 10% DC)",
        "868.0–868.6 MHz (14 dBm, 1% DC)",
      ],
      restrictedBands: [],
      summary:
        "Standard EU868 ISM band. 869.525 MHz permits up to 27 dBm ERP (10% duty cycle); 868.0–868.6 MHz permits 14 dBm (1% duty cycle).",
    };
  }

  // North America (FCC Part 15.247 / ISED)
  if (nLat >= 24.0 && nLat <= 60.0 && nLon >= -130.0 && nLon <= -60.0) {
    return {
      region: "North America",
      authority: "FCC Part 15.247 / ISED",
      status: "open",
      recommendedBands: ["902–928 MHz (US915, up to 30 dBm)"],
      restrictedBands: ["868 MHz"],
      summary:
        "FCC Part 15.247 / ISED US915 ISM band (902–928 MHz) open for spread-spectrum LoRa links up to 30 dBm conducted.",
    };
  }

  // Japan (TELEC / ARIB STD-T108)
  if (nLat >= 24.0 && nLat <= 46.0 && nLon >= 122.0 && nLon <= 146.5) {
    return {
      region: "Japan",
      authority: "TELEC / ARIB STD-T108",
      status: "open",
      recommendedBands: ["920.6–923.4 MHz (AS923-JP, 13 dBm, LBT)"],
      restrictedBands: ["868 MHz", "915 MHz"],
      summary:
        "Japan AS923 (920 MHz band) requires Listen-Before-Talk (LBT), 20 mW (13 dBm) ceiling, and TELEC-certified radio modules.",
    };
  }

  // Australia & New Zealand (ACMA / RSM)
  if (nLat >= -47.5 && nLat <= -10.0 && nLon >= 112.0 && nLon <= 179.0) {
    return {
      region: "Australia & New Zealand",
      authority: "ACMA / RSM (AU915)",
      status: "open",
      recommendedBands: ["915–928 MHz (AU915, up to 30 dBm EIRP)"],
      restrictedBands: ["868 MHz"],
      summary:
        "ACMA LIPD Class Licence allows 915–928 MHz spread-spectrum LoRa up to 1 W (30 dBm) EIRP.",
    };
  }

  // India (WPC IN865)
  if (nLat >= 6.5 && nLat <= 35.5 && nLon >= 68.0 && nLon <= 97.5) {
    return {
      region: "India",
      authority: "WPC India (IN865)",
      status: "open",
      recommendedBands: ["865–867 MHz (IN865, up to 30 dBm ERP)"],
      restrictedBands: ["868–870 MHz"],
      summary:
        "India WPC license-exempt band operates strictly within 865–867 MHz (IN865). Avoid EU868 869.525 MHz channels.",
    };
  }

  return {
    region: "Global / Other",
    authority: "Local Spectrum Regulator",
    status: "advisory",
    recommendedBands: ["433 MHz / 2.4 GHz (check local SRD table)"],
    restrictedBands: [],
    summary:
      "Confirm local ISM band allocations, ERP ceilings, and duty-cycle regulations prior to RF transmission.",
  };
}

export function calculateLinkBudget({
  lat1,
  lon1,
  lat2,
  lon2,
  freqMhz = 869.525,
  bwKhz = 125,
  sf = 9,
  txPowerDbm = 17,
  txGainDbi = 3,
  rxGainDbi = 3,
  clutterLossDb = 12,
  h1Meters = 15,
  h2Meters = 15,
}) {
  const pLat1 = Number(lat1);
  const pLon1 = Number(lon1);
  const pLat2 = Number(lat2);
  const pLon2 = Number(lon2);
  const fMhz = Number(freqMhz) > 0 ? Number(freqMhz) : 869.525;
  const bw = Number(bwKhz) > 0 ? Number(bwKhz) : 125;
  const spread = Math.min(12, Math.max(7, Math.round(Number(sf) || 9)));
  const txPwr = Number.isFinite(Number(txPowerDbm)) ? Number(txPowerDbm) : 17;
  const txGain = Number.isFinite(Number(txGainDbi)) ? Number(txGainDbi) : 3;
  const rxGain = Number.isFinite(Number(rxGainDbi)) ? Number(rxGainDbi) : 3;
  const clutter = Number.isFinite(Number(clutterLossDb)) ? Number(clutterLossDb) : 12;

  const distanceKm = haversineKm(pLat1, pLon1, pLat2, pLon2);
  const bearingDeg = initialBearingDeg(pLat1, pLon1, pLat2, pLon2);
  const fsplDb = freeSpacePathLossDb(distanceKm, fMhz);
  const totalLossDb = fsplDb + clutter;
  const rxPowerDbm = txPwr + txGain + rxGain - totalLossDb;
  const sensitivityDbm = loraSensitivityDbm(spread, bw);
  const marginDb = rxPowerDbm - sensitivityDbm;
  const fresnelMidpointM = fresnelMidpointRadiusM(distanceKm, fMhz);
  const horizonKm = radioHorizonKm(h1Meters, h2Meters);

  let verdict;
  if (marginDb >= 15 && distanceKm <= horizonKm) {
    verdict = "Strong LoS Link";
  } else if (marginDb >= 5 && distanceKm <= horizonKm) {
    verdict = "Viable Link";
  } else if (marginDb >= 0) {
    verdict = "Marginal / Fresnel-Sensitive";
  } else {
    verdict = "Unlikely (below noise floor)";
  }

  return {
    distanceKm: round(distanceKm, 2),
    bearingDeg: round(bearingDeg, 1),
    freqMhz: fMhz,
    bwKhz: bw,
    sf: spread,
    txPowerDbm: txPwr,
    txGainDbi: txGain,
    rxGainDbi: rxGain,
    clutterLossDb: clutter,
    fsplDb: round(fsplDb, 2),
    totalLossDb: round(totalLossDb, 2),
    rxPowerDbm: round(rxPowerDbm, 2),
    sensitivityDbm: round(sensitivityDbm, 2),
    marginDb: round(marginDb, 2),
    fresnelMidpointM: round(fresnelMidpointM, 2),
    horizonKm: round(horizonKm, 2),
    verdict,
    regulatoryA: getRegulatoryProfile(pLat1, pLon1),
    regulatoryB: getRegulatoryProfile(pLat2, pLon2),
  };
}
