import type { LanguageId } from './languages.ts';

export interface Sample { title: string; language: LanguageId; code: string }

export const SAMPLES: Sample[] = [
  {
    title: 'Shopping cart',
    language: 'javascript',
    code: `// Totals for a small shop
const cart = [
  { name: "Notebook", price: 45, count: 3 },
  { name: "Pen", price: 12.5, count: 4 },
  { name: "Backpack", price: 1299, count: 1 },
];

function total(items) {
  let sum = 0;
  for (const item of items) {
    sum += item.price * item.count;
  }
  return sum;
}

const cheap = cart.filter((item) => item.price < 50).map((item) => item.name);

console.log("Cheap things:", cheap.join(", "));
console.log(\`Total: \${total(cart).toFixed(2)}\`);
`,
  },
  {
    title: 'Binary search',
    language: 'javascript',
    code: `// Halves the search area on every turn
function binarySearch(numbers, wanted) {
  let low = 0;
  let high = numbers.length - 1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (numbers[middle] === wanted) {
      return middle;
    } else if (numbers[middle] < wanted) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return -1;
}

const scores = [3, 8, 15, 23, 42, 57, 91];
console.log("42 is at", binarySearch(scores, 42));
console.log("50 is at", binarySearch(scores, 50));
`,
  },
  {
    title: 'Bank account class',
    language: 'javascript',
    code: `class Account {
  constructor(owner, balance = 0) {
    this.owner = owner;
    this.balance = balance;
    this.history = [];
  }

  deposit(amount) {
    this.balance += amount;
    this.history.push(amount);
    return this;
  }

  withdraw(amount) {
    if (amount > this.balance) {
      throw new Error("Not enough money");
    }
    this.balance -= amount;
    this.history.push(-amount);
  }
}

const account = new Account("Asha", 100);
account.deposit(50).deposit(25);

try {
  account.withdraw(500);
} catch (error) {
  console.log("Stopped:", error.message);
}

account.withdraw(60);
console.log(account.owner, "has", account.balance);
console.log(account.history);
`,
  },
  {
    title: 'Word counter',
    language: 'python',
    code: `# Counts words and shows the most common ones
def count_words(text: str) -> dict:
    counts = {}
    for word in text.lower().split():
        word = word.strip()
        counts[word] = counts.get(word, 0) + 1
    return counts


line = "the cat saw the dog and the dog saw the cat"
counts = count_words(line)

for word, times in sorted(counts.items(), key=lambda pair: (-pair[1], pair[0])):
    print(f"{word:<5} {times}")
`,
  },
  {
    title: 'Prime numbers',
    language: 'python',
    code: `import math


def is_prime(number):
    """Checks one number by trying every possible divisor."""
    if number < 2:
        return False
    for divisor in range(2, math.isqrt(number) + 1):
        if number % divisor == 0:
            return False
    return True


primes = [n for n in range(2, 50) if is_prime(n)]
print("Primes:", primes)
print("How many:", len(primes))
print("Sum:", sum(primes))
`,
  },
  {
    title: 'Shapes',
    language: 'python',
    code: `import math


class Shape:
    def __init__(self, name):
        self.name = name

    def area(self):
        return 0

    def describe(self):
        return f"{self.name}: {self.area():.2f}"


class Circle(Shape):
    def __init__(self, radius):
        super().__init__("Circle")
        self.radius = radius

    def area(self):
        return math.pi * self.radius ** 2


class Rectangle(Shape):
    def __init__(self, width, height):
        super().__init__("Rectangle")
        self.width = width
        self.height = height

    def area(self):
        return self.width * self.height


shapes = [Circle(3), Rectangle(4, 5.5)]
for shape in shapes:
    print(shape.describe())

largest = max(shapes, key=lambda shape: shape.area())
print("Largest:", largest.name)
`,
  },
];
