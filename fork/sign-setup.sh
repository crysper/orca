#!/usr/bin/env bash
set -euo pipefail

CERT_NAME="Orca Local Fork"
KEYCHAIN="$HOME/Library/Keychains/login.keychain-db"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: sign-setup.sh is only supported on macOS." >&2
  exit 1
fi

if security find-identity -v -p codesigning 2>/dev/null | grep -Fq "\"${CERT_NAME}\""; then
  echo "Certificate \"${CERT_NAME}\" is already installed and valid for code signing:"
  security find-identity -v -p codesigning | grep -F "\"${CERT_NAME}\""
  echo ""
  echo "fork/build.sh will automatically sign local builds with \"${CERT_NAME}\"."
  exit 0
fi

echo "Creating persistent self-signed Code Signing certificate \"${CERT_NAME}\"..."
echo "This preserves macOS TCC folder permissions across local fork rebuilds."
echo ""

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

cat >"$TMP_DIR/cert.cnf" <<EOF
[ req ]
distinguished_name = req_dn
x509_extensions = v3_codesign
prompt = no

[ req_dn ]
CN = ${CERT_NAME}

[ v3_codesign ]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
EOF

openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "$TMP_DIR/key.pem" \
  -out "$TMP_DIR/cert.pem" \
  -days 3650 \
  -config "$TMP_DIR/cert.cnf" >/dev/null 2>&1

P12_PASS="$(openssl rand -hex 16)"
openssl pkcs12 -export \
  -legacy \
  -inkey "$TMP_DIR/key.pem" \
  -in "$TMP_DIR/cert.pem" \
  -out "$TMP_DIR/cert.p12" \
  -passout "pass:${P12_PASS}" 2>/dev/null \
|| openssl pkcs12 -export \
  -inkey "$TMP_DIR/key.pem" \
  -in "$TMP_DIR/cert.pem" \
  -out "$TMP_DIR/cert.p12" \
  -passout "pass:${P12_PASS}"

security import "$TMP_DIR/cert.p12" \
  -k "$KEYCHAIN" \
  -P "$P12_PASS" \
  -T /usr/bin/codesign \
  -T /usr/bin/security >/dev/null

echo "Imported \"${CERT_NAME}\" into ${KEYCHAIN}."
echo "macOS will now prompt to mark the certificate trusted for Code Signing..."

if security add-trusted-cert -p codeSign -k "$KEYCHAIN" "$TMP_DIR/cert.pem"; then
  echo ""
  echo "Done! Verifying code signing identity:"
  security find-identity -v -p codesigning | grep -F "\"${CERT_NAME}\"" || true
else
  echo ""
  echo "Automatic trust failed or was cancelled. To finish manually:"
  echo "  1. Open Keychain Access -> login -> Certificates"
  echo "  2. Double-click \"${CERT_NAME}\""
  echo "  3. Expand Trust -> set Code Signing to \"Always Trust\""
  exit 1
fi
