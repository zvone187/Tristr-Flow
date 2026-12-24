import SwiftUI

struct SignInView: View {
    @Environment(AccountSession.self) private var account
    @Environment(\.verticalSizeClass) private var verticalSize
    @Environment(\.colorScheme) private var colorScheme
    @State private var email = ""
    @State private var password = ""
    @State private var creating = false
    @State private var usingGoogle = false
    @FocusState private var focus: Field?

    private enum Field { case email, password }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                if focus == nil && verticalSize != .compact {
                    welcome
                }

                Picker("Account", selection: $creating) {
                    Text("Sign in").tag(false)
                    Text("Create account").tag(true)
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("signInMode")
                .onChange(of: creating) {
                    account.clearMessage()
                    password = ""
                    focus = nil
                }

                Button(action: signInWithGoogle) {
                    HStack(spacing: 12) {
                        if usingGoogle && account.phase == .signingIn {
                            ProgressView()
                        } else {
                            Image("GoogleG").resizable().scaledToFit().frame(width: 20, height: 20)
                                .accessibilityHidden(true)
                        }
                        Text("Continue with Google")
                            .font(.body.weight(.medium))
                    }
                    .foregroundStyle(Theme.text)
                    .padding(.horizontal)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .paperCard(radius: 32)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("signInGoogle")

                HStack(spacing: 12) {
                    Theme.border.frame(height: 1)
                    Text("or use email").font(.footnote).foregroundStyle(Theme.muted)
                    Theme.border.frame(height: 1)
                }

                emailForm
                if let message = account.message {
                    Text(message).foregroundStyle(.red)
                        .font(.subheadline)
                        .multilineTextAlignment(.center)
                        .accessibilityIdentifier("signInMessage")
                }
                Button(action: submit) {
                    if account.phase == .signingIn && !usingGoogle {
                        ProgressView(creating ? "Creating account…" : "Signing in…")
                            .tint(Theme.background)
                    } else {
                        Text(creating ? "Create account" : "Sign in")
                    }
                }
                .buttonStyle(PrimaryAction())
                .disabled(!canSubmit)
                .accessibilityIdentifier("signInSubmit")
            }
            .disabled(account.phase == .signingIn)
            .frame(maxWidth: 430)

            VStack(spacing: 0) {
                Text("We use a random installation ID to measure app opens and sign-in results.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(Theme.muted)
                HStack(spacing: 24) {
                    Link("Privacy policy", destination: Theme.privacy).frame(minHeight: 44)
                    Link("Terms of use", destination: Theme.terms).frame(minHeight: 44)
                }
            }
            .font(.footnote)
            .frame(maxWidth: 390)
            .padding(.top, 14)
        }
        .contentMargins(.horizontal, 22, for: .scrollContent)
        .contentMargins(.vertical, 12, for: .scrollContent)
        .scrollDismissesKeyboard(.interactively)
    }

    private var welcome: some View {
        VStack(spacing: 16) {
            if let lake = Theme.lake {
                Image(uiImage: lake)
                    .resizable().scaledToFill()
                    .frame(maxWidth: .infinity, maxHeight: 138)
                    .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    .brightness(colorScheme == .dark ? -0.18 : 0)
                    .accessibilityHidden(true)
            }
            (Text("Your text, ") + Text("out loud.").italic().foregroundColor(Theme.accent))
                .font(.system(.largeTitle, design: .serif, weight: .medium))
                .foregroundStyle(Theme.text)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
        }
    }

    private var emailForm: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("Email", text: $email, prompt: Text("Email").foregroundColor(Theme.muted))
                .keyboardType(.emailAddress)
                .textContentType(.username)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .focused($focus, equals: .email)
                .submitLabel(.next)
                .onSubmit { focus = .password }
                .accessibilityIdentifier("signInEmail")
                .padding(.horizontal, 16)
                .frame(minHeight: 50)
                .paperCard(radius: 14, focused: focus == .email)
            SecureField("Password", text: $password, prompt: Text("Password").foregroundColor(Theme.muted))
                .textContentType(creating ? .newPassword : .password)
                .focused($focus, equals: .password)
                .submitLabel(.go)
                .onSubmit(submit)
                .accessibilityIdentifier("signInPassword")
                .padding(.horizontal, 16)
                .frame(minHeight: 50)
                .paperCard(radius: 14, focused: focus == .password)
            if creating {
                Text("Use at least 8 characters.")
                    .font(.footnote).foregroundStyle(Theme.muted)
            }
        }
        .textFieldStyle(.plain)
    }

    private var canSubmit: Bool {
        account.phase == .signedOut && !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !password.isEmpty && (!creating || password.utf16.count >= 8)
    }

    private func signInWithGoogle() {
        focus = nil
        password = ""
        usingGoogle = true
        Task { await account.signInWithGoogle() }
    }

    private func submit() {
        guard canSubmit else { return }
        focus = nil
        usingGoogle = false
        let address = email
        let enteredPassword = password
        password = ""
        Task {
            if creating {
                await account.signUp(email: address, password: enteredPassword)
            } else {
                await account.signIn(email: address, password: enteredPassword)
            }
        }
    }
}
